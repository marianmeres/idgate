#!/bin/sh
# `pnpm run smoke:image`: does the image work for somebody who deploys it?
#
# It makes a deployment directory of its own over the example's configuration, and checks what
# the compose file and the deploy script refuse there. Then it builds the image, deploys it,
# signs a person in over the port of the host, asks who the example's agent is, and asks once
# more from a second container, as the server of an app would.
#
# It is not a part of `ci`, because it needs the Docker daemon, and the network for the base
# image and the dependencies. It never pushes anything, and removes only what it made: the
# project, the network, the image and the port are its own. `IDGATE_SMOKE_PORT` pins the port.

set -eu
cd "$(dirname "$0")/.."

tag="smoke-$(date +%s)-$$"
image="idgate:$tag"
# the name of the compose project and of its network, and the start of the second container's
name="idgate-$tag"
asker="$name-asker"
work="$(mktemp -d)"
deployment="$work/deployment"
is_deployed=""

# Runs a command in the deployment directory, without the variables of this shell: they would
# win over `.env`. Only what says where Docker is stays.
there() {
	(cd "$deployment" && env -i PATH="$work/bin:$PATH" HOME="$HOME" \
		${DOCKER_HOST:+"DOCKER_HOST=$DOCKER_HOST"} \
		${DOCKER_CONTEXT:+"DOCKER_CONTEXT=$DOCKER_CONTEXT"} \
		"$@")
}

# Runs a command whose output is shown only when it fails.
quietly() {
	"$@" >"$work/output" 2>&1 || {
		cat "$work/output" >&2
		return 1
	}
}

# Kept, because a signal can come while the output of a command goes to a file.
exec 3>&1 4>&2

clean_up() {
	status=$?
	exec 1>&3 2>&4
	trap - EXIT
	# to its end, also when somebody has no patience
	trap '' INT TERM
	set +e
	if [ -n "$is_deployed" ]; then
		[ "$status" -eq 0 ] || there docker compose logs --tail 40 app >&2
		# It is there only when the run was cut short while it asked.
		if docker container inspect "$asker" >/dev/null 2>&1; then
			quietly docker rm --force --volumes "$asker" || status=1
		fi
		quietly there docker compose down --volumes || status=1
	fi
	if docker image inspect "$image" >/dev/null 2>&1; then
		quietly docker image rm "$image" || status=1
	fi
	rm -rf "${work:?}" || status=1
	if [ "$status" -eq 0 ]; then
		echo "smoke:image passed"
	else
		echo "smoke:image failed" >&2
	fi
	exit "$status"
}
trap clean_up EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
	echo "smoke:image: $*" >&2
	exit 1
}

# refuses <what the refusal has to say> <command...>
refuses() {
	expected="$1"
	shift
	if there "$@" >"$work/output" 2>&1; then
		fail "it must be refused, because of $expected: $*"
	fi
	grep -qF -e "$expected" "$work/output" || {
		cat "$work/output" >&2
		fail "the refusal does not say \"$expected\": $*"
	}
}

docker info >/dev/null 2>&1 || fail "the Docker daemon does not answer"

for script in build-image deploy smoke-image; do
	sh -n "scripts/$script.sh"
done

# --- the deployment directory ---------------------------------------------------------

echo "checking what the compose file and the deploy script refuse"
mkdir -p "$deployment/scripts" "$deployment/log"
cp docker-compose.yaml "$deployment/"
cp scripts/deploy.sh "$deployment/scripts/"
cp -R example/config "$deployment/config"
# Closed to everybody but their owner, who the container is to run as.
chmod 600 "$deployment"/config/*.csv
chmod 700 "$deployment/log"

refuses "no .env" sh scripts/deploy.sh

cp .env.example "$deployment/.env"
refuses "APP_IMAGE_TAG" docker compose config
sed -e 's/^APP_IMAGE_TAG=$/&0.1.0/' \
	-e 's|^PUBLIC_URL=$|&https://example.com/id|' \
	-e 's/^SESSION_SECRET=$/&not-a-secret-but-long-enough-for-one/' \
	-e 's/^SMTP_FROM=$/&idgate@example.com/' \
	.env.example >"$work/filled.env"

for variable in APP_IMAGE APP_IMAGE_TAG PUBLIC_URL SESSION_SECRET; do
	sed "s/^$variable=.*/$variable=/" "$work/filled.env" >"$deployment/.env"
	refuses "variable $variable is missing" docker compose config
	refuses "variable $variable is missing" sh scripts/deploy.sh
done

sed 's/^APP_IMAGE_TAG=.*/APP_IMAGE_TAG=0.1:0/' "$work/filled.env" >"$deployment/.env"
refuses "cannot be an image tag" sh scripts/deploy.sh
# a registry that nobody is at
sed 's|^APP_IMAGE=.*|APP_IMAGE=127.0.0.1:1/idgate|' "$work/filled.env" >"$deployment/.env"
refuses "nothing has changed" sh scripts/deploy.sh
cp "$work/filled.env" "$deployment/.env"
refuses "Usage" sh scripts/deploy.sh 0.1.0
for dir in config log; do
	mv "$deployment/$dir" "$work/away"
	refuses "no $dir/" sh scripts/deploy.sh
	mv "$work/away" "$deployment/$dir"
done

echo "checking what the compose file comes to"
there docker compose config --format json >"$work/compose.json"
sed -e 's/^IDENTITY_NETWORK=.*/IDENTITY_NETWORK=club/' \
	-e 's/^IDENTITY_HOST=.*/IDENTITY_HOST=who/' \
	-e 's/^# APP_UID=.*/APP_UID=1002/' \
	-e 's/^# APP_GID=.*/APP_GID=1003/' \
	"$work/filled.env" >"$deployment/.env"
there docker compose config --format json >"$work/compose-renamed.json"

node --input-type=module - "$work/compose.json" "$work/compose-renamed.json" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const [resolved, renamed] = process.argv
	.slice(2)
	.map((file) => JSON.parse(readFileSync(file, "utf8")));

assert.equal(resolved.name, "idgate");
assert.deepEqual(Object.keys(resolved.services), ["app"]);
const { app } = resolved.services;
assert.equal(app.image, "ghcr.io/marianmeres/idgate:0.1.0");

const ports = app.ports.map((p) => [p.host_ip, String(p.published), p.target]);
assert.deepEqual(ports, [["127.0.0.1", "21499", 21499]]);

assert.equal(app.user, "1000:1000");
assert.equal(renamed.services.app.user, "1002:1003");

const volumes = app.volumes.map((v) => [v.type, basename(v.source), v.target, !!v.read_only]);
assert.deepEqual(volumes, [
	["bind", "config", "/config", true],
	["bind", "log", "/log", false],
]);

// the one network, by the name that other projects join it under
for (const [{ services, networks }, network, host] of [
	[resolved, "idgate", "idgate"],
	[renamed, "club", "who"],
]) {
	assert.deepEqual(Object.keys(networks), ["identity"]);
	assert.equal(networks.identity.name, network);
	assert.ok(!networks.identity.external, "it waits for somebody else to make the network");
	assert.deepEqual(services.app.networks, { identity: { aliases: [host] } });
}

assert.partialDeepStrictEqual(app.environment, {
	HOST: "0.0.0.0",
	PORT: "21499",
	CONFIG_DIR: "/config",
	LOG_DIR: "/log",
	PUBLIC_URL: "https://example.com/id",
	SMTP_FROM: "idgate@example.com",
});
JS

# --- the image ------------------------------------------------------------------------

echo "building $image"
sh scripts/build-image.sh "$tag"
[ "$(docker image inspect --format '{{.Config.User}}' "$image")" = "node" ] ||
	fail "the image does not run as node"

# --- the deployment -------------------------------------------------------------------

port="${IDGATE_SMOKE_PORT:-$(node --input-type=module --eval '
	import { createServer } from "node:net";
	const server = createServer().listen(0, "127.0.0.1", () => {
		console.log(server.address().port);
		server.close();
	});
')}"
sed -e "s/^APP_IMAGE=.*/APP_IMAGE=idgate/" \
	-e "s/^APP_IMAGE_TAG=.*/APP_IMAGE_TAG=$tag/" \
	-e "s/^APP_PORT=.*/APP_PORT=$port/" \
	-e "s/^# APP_UID=.*/APP_UID=$(id -u)/" \
	-e "s/^# APP_GID=.*/APP_GID=$(id -g)/" \
	-e "s/^COMPOSE_PROJECT_NAME=.*/COMPOSE_PROJECT_NAME=$name/" \
	-e "s/^IDENTITY_NETWORK=.*/IDENTITY_NETWORK=$name/" \
	-e "s/^# MAIL_TRANSPORT=.*/MAIL_TRANSPORT=log/" \
	-e "s/^# PASSWORDS=.*/PASSWORDS=true/" \
	"$work/filled.env" >"$work/smoke.env"

# In front of the real `docker`, for the deploy script: there is nowhere to pull this image
# from, and it is on this machine already. Everything else is passed on.
mkdir "$work/bin"
cat >"$work/bin/docker" <<SH
#!/bin/sh
[ "\$*" != "compose pull app" ] || exit 0
exec "$(command -v docker)" "\$@"
SH
chmod +x "$work/bin/docker"

echo "deploying it with a setting that cannot work"
is_deployed=yes
sed 's/^SESSION_SECRET=.*/SESSION_SECRET=too-short/' "$work/smoke.env" >"$deployment/.env"
refuses "must be at least 32 characters long" sh scripts/deploy.sh

echo "deploying it"
cp "$work/smoke.env" "$deployment/.env"
quietly there sh scripts/deploy.sh || fail "it could not be deployed"
container="$(there docker compose ps --quiet app)"
health="$(docker inspect --format '{{.State.Status}} {{.State.Health.Status}}' "$container")"
[ "$health" = "running healthy" ] || fail "the container is not healthy: $health"
user="$(docker exec "$container" id -u)"
[ "$user" = "$(id -u)" ] || fail "the container runs as uid $user, and not as APP_UID says"

echo "using it on port $port"
node --input-type=module - "http://127.0.0.1:$port/id" "$container" <<'JS'
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { EXAMPLE_PASSWORD } from "./example/password.ts";
import { EXAMPLE_TOKEN } from "./example/token.ts";
import { verifyPassword } from "./src/passwords.ts";
import { createCookieJar, waitFor } from "./tests/helpers.ts";

const [base, container] = process.argv.slice(2);
/** Runs `docker`, and returns what it prints to its standard output. */
const docker = (...args) =>
	execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const jar = createCookieJar();

/** Sends what the browser of a person would, through a proxy at the public address. */
async function send(method, path, { body, ...headers } = {}) {
	const response = await fetch(base + path, {
		method,
		headers: {
			origin: "https://example.com",
			"content-type": "application/json",
			cookie: jar.header(),
			...headers,
		},
		body: body && JSON.stringify(body),
		signal: AbortSignal.timeout(10_000),
	});
	const text = await response.text();
	assert.equal(response.status, 200, `${method} ${path}: ${text}`);
	jar.store(response);
	return { text, json: () => JSON.parse(text) };
}

assert.deepEqual((await send("GET", "/health")).json(), { ok: true });
const page = await send("GET", "/");
const script = /src="\.(\/assets\/[^"]+\.js)"/.exec(page.text)?.[1];
assert.ok(script, "the page names no script in assets/");
assert.notEqual((await send("GET", script)).text, "");
assert.match((await send("GET", "/theme.css")).text, /--stuic-color-background:/);

const whoami = async (headers) => (await send("GET", "/api/whoami", headers)).json();
assert.deepEqual(await whoami(), {
	contract: 1,
	identity: null,
	loginUrl: "https://example.com/id/",
	logoutUrl: "https://example.com/id/api/logout",
});

const email = "jana@example.com";
await send("POST", "/api/otp/request", { body: { email } });
const codeInTheLog = () => /^\s*(\d{6})\s*$/m.exec(docker("logs", container))?.[1];
await waitFor(() => codeInTheLog() !== undefined, "the code in the log", 10_000);
await send("POST", "/api/otp/verify", { body: { email, code: codeInTheLog() } });
assert.deepEqual((await whoami()).identity, {
	id: "m-7k3q9x2a",
	kind: "person",
	email,
	name: "Jana Nová",
	groups: ["board"],
});

const { identity } = await whoami({ authorization: `Bearer ${EXAMPLE_TOKEN}` });
assert.deepEqual(identity, {
	id: "a-example-bot",
	kind: "agent",
	email: null,
	name: "Example bot",
	groups: ["bots"],
});

// What it prints is in no message here: it holds a token.
const printed = docker("exec", container, "node", "dist/cli/new-token.js");
const [, token, hash] = /^token: (idg_\S+)\ntoken_hash: (\S+)\n$/.exec(printed) ?? [];
assert.ok(token && hash, "new-token does not print a token and a hash");
const isItsHash = createHash("sha256").update(token).digest("hex") === hash;
assert.ok(isItsHash, "new-token prints a hash of something else");

// The example's password signs its person in, as the code did.
const password = EXAMPLE_PASSWORD;
const withPassword = await send("POST", "/api/password/verify", { body: { email, password } });
assert.equal(withPassword.json().identity.id, "m-7k3q9x2a");

// Nor is this in a message: it holds a password.
const made = docker("exec", container, "node", "dist/cli/new-password.js");
const [, newPassword, passwordHash] =
	/^password: (\S+)\npassword_hash: (\S+)\n$/.exec(made) ?? [];
assert.ok(newPassword && passwordHash, "new-password does not print a password and a hash");
const isHashOfIt = await verifyPassword(newPassword, passwordHash);
assert.ok(isHashOfIt, "new-password prints a hash of something else");
JS

grep -q '"event":"login_ok"' "$deployment"/log/access-*.jsonl ||
	fail "the sign-in is not in the access log on the host"

echo "asking it from another container"
contract="$(docker run --rm --name "$asker" --network "$name" "$image" \
	node --input-type=module --eval '
		const url = "http://idgate:21499/id/api/whoami";
		const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
		console.log((await response.json()).contract);
	')"
[ "$contract" = "1" ] || fail "another container gets another answer: $contract"

quietly there docker compose stop app || fail "it could not be stopped"
code="$(docker inspect --format '{{.State.ExitCode}}' "$container")"
[ "$code" = "0" ] || fail "the container exited with $code when it was stopped"
