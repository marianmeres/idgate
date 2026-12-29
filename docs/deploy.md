# Deploying idgate

One idgate for a site is one container, or one process, behind the reverse proxy that has the site's
certificate. This page runs it with Docker Compose. An app that works alone does not need any of this:
it runs [idgate inside itself](./embedding.md). What a setting means is in
[the configuration](./configuration.md).

- [The image](#the-image)
- [The first start](#the-first-start)
- [The user of the container](#the-user-of-the-container)
- [The reverse proxy](#the-reverse-proxy)
- [The identity URL of an app](#the-identity-url-of-an-app)
- [Apps in containers](#apps-in-containers)
- [Apps on other hosts of the site](#apps-on-other-hosts-of-the-site)
- [The countries in the access log](#the-countries-in-the-access-log)
- [One container, and what a restart costs](#one-container-and-what-a-restart-costs)
- [What to back up](#what-to-back-up)
- [Upgrade](#upgrade)
- [In the server of an app](#in-the-server-of-an-app)
- [Without Docker](#without-docker)

## The image

`ghcr.io/marianmeres/idgate:<version>`, for `linux/amd64`. There is no tag `latest`, so a deployment
always says which version it runs. On another processor build it from the repository, with
`sh scripts/build-image.sh <version>`. To only try a deployment out on a Mac with an Apple processor, let
Docker emulate the other one: `DOCKER_DEFAULT_PLATFORM=linux/amd64 sh scripts/deploy.sh`. Without that,
the pull ends with "no matching manifest".

|                             | In the container                             |
| --------------------------- | -------------------------------------------- |
| Port                        | `21499`                                      |
| The configuration directory | `/config`, only read                         |
| The access log              | `/log`                                       |
| User                        | `node`, uid 1000, unless `APP_UID` is set    |
| Health check                | asks `health` under the path of `PUBLIC_URL` |

## The first start

**1. A directory on the host.** Take the three files from the repository, at the tag of the version that
you deploy (`v0.1.0` for `0.1.0`), and make the two directories:

```
docker-compose.yaml
.env                   from .env.example
scripts/deploy.sh
config/                people.csv, agents.csv, passwords.csv, the look and the texts
log/                   the access log
```

The container has to be able to read `config/` and to write into `log/`. So when your user is not uid 1000,
say in the next step [who runs it](#the-user-of-the-container).

**2. The settings.** Copy `.env.example` to `.env` and fill in the empty ones. For a site at
`https://example.com` whose idgate is under `/id`:

```sh
APP_IMAGE_TAG=0.1.0
PUBLIC_URL=https://example.com/id
SESSION_SECRET=
CLIENT_IP_HEADER=x-real-ip
SMTP_FROM=idgate@example.com
SMTP_HOST=smtp.example.com
```

A deployment without a mail server has `MAIL_TRANSPORT=none` and `PASSWORDS=true` in place of the two
`SMTP_…` lines, and people sign in with [a password](./configuration.md#the-passwords).

`openssl rand -hex 32` makes the `SESSION_SECRET`. The file has secrets in it, so only you should be able
to read it: `chmod 600 .env`. Compose reads a `$` as the start of a variable, so write `$$` for one in a
password.

**3. The people.** Write [`config/people.csv`](./configuration.md#the-people),
[`config/agents.csv`](./configuration.md#the-agents) when there are agents, and
[`config/passwords.csv`](./configuration.md#the-passwords) when people sign in with a password. An edit
takes no restart.

**4. Start it.** The script pulls the version that `.env` names, starts it, and waits until it is
healthy. When it is not, the script fails and shows the last lines of the log:

```sh
sh scripts/deploy.sh
```

idgate now answers on `127.0.0.1:21499` of the host. `APP_PORT` is another port. After a change in
`.env`, run the same script. `docker compose logs app` shows what is wrong with a row of a file, and
whether the mail server can be reached.

A second idgate on the same host needs a directory, an `APP_PORT`, a `COMPOSE_PROJECT_NAME`, an
`IDENTITY_NETWORK` and a `PUBLIC_URL` of its own.

## The user of the container

**Run it as the owner of `config/` and `log/`.** `id -u` and `id -g` print the two numbers for `.env`:

```sh
APP_UID=1002
APP_GID=1002
```

The files then need to be open to nobody else: `chmod 600 config/*.csv` keeps the list of the people from
the other accounts of the host. The access log belongs to the same user, who can copy it and clean it up
without `sudo`. Do not set `0`, which is root.

Without the two settings the container runs as uid 1000. Where that is not the owner, the other way is to
give that user the log, with `sudo chown 1000:1000 log`, and to let it read `config/`.

## The reverse proxy

The proxy has the certificate, and passes everything under the path of `PUBLIC_URL` on to
`127.0.0.1:21499`. **It keeps the path.** For nginx, in the `server` block of the site:

```nginx
location /id/ {
	proxy_pass http://127.0.0.1:21499;
	proxy_set_header Host $host;
	proxy_set_header X-Real-IP $remote_addr;
}
```

`proxy_pass` has no slash and no path at its end, because with one nginx would cut `/id/` off.

**`CLIENT_IP_HEADER=x-real-ip`** tells idgate to take the visitor's address from that header. It counts
the attempts to sign in for each address. Without the setting all visitors have the address of the
proxy, so one of them who tries too often keeps everybody else from signing in for a while.

The proxy has to overwrite the header, as above. When it passes on what a visitor has sent, a visitor can
choose a new address for every attempt, and the limit is gone. The header must hold one address and
nothing else, so `X-Forwarded-For` works only when the proxy sets it to exactly that. idgate reads no
other header for this.

**A limit for `api/whoami`.** idgate has none: the apps ask on every request, and it cannot tell one
visitor of an app from another. The apps ask it directly and not through the proxy, so a limit there
stops only those who ask from outside:

```nginx
# in the http block
limit_req_zone $binary_remote_addr zone=whoami:10m rate=5r/s;

# in the server block
location = /id/api/whoami {
	limit_req zone=whoami burst=20 nodelay;
	limit_req_status 429;
	proxy_pass http://127.0.0.1:21499;
	proxy_set_header Host $host;
}
```

## The identity URL of an app

An app has one setting for idgate: the address at which **the app's server** reaches it, with the path of
`PUBLIC_URL`.

| Where the app runs               | Its identity URL                                                |
| -------------------------------- | --------------------------------------------------------------- |
| On the same host, without Docker | `http://127.0.0.1:21499/id`                                     |
| In a container on the same host  | `http://idgate:21499/id`, in [the network](#apps-in-containers) |
| On another host                  | the public one, `https://example.com/id`                        |

The path is needed in each of them: idgate answers only under it. The addresses that the browser goes to
are in idgate's answer, and are always the public ones.

To see whether an app's server reaches idgate, ask from there. The answer has `"identity":null` in it:

```sh
curl -sS http://127.0.0.1:21499/id/api/whoami
```

## Apps in containers

A container cannot reach another one through the loopback address of the host. So the compose file of
idgate makes a network with the name `idgate`, in which it is the host `idgate`. The compose project of
an app joins it:

```yaml
services:
  app:
    environment:
      IDENTITY_URL: "http://idgate:21499/id"
    networks: [default, idgate]

networks:
  idgate:
    external: true
```

`IDENTITY_URL` is what this app calls the setting. `default` keeps the app in its own network as well.

Start idgate first, because it makes the network. `IDENTITY_NETWORK` and `IDENTITY_HOST` in the `.env` of
idgate change the two names. A second idgate on the host needs another network.

Only the apps belong in this network. Whoever is in it reaches idgate past the reverse proxy, and could write
any address into the header that `CLIENT_IP_HEADER` names.

## Apps on other hosts of the site

An app under the same host as idgate needs nothing more. For an app at `https://app.example.com`, with
idgate at `https://example.com/id`, set both of these for idgate:

```sh
COOKIE_DOMAIN=example.com
ALLOWED_ORIGINS=https://app.example.com
```

- **`COOKIE_DOMAIN`** shares the session with the subdomains. It is the host of `PUBLIC_URL` or a parent of
  it. Without it the browser does not send the session to the app, and every person is nobody there.
- **`ALLOWED_ORIGINS`** are the origins to which idgate sends people back after they have signed in, and
  whose pages may sign them out. Without it a person stays on the page of idgate.

With `COOKIE_DOMAIN` the browser sends the session to **every** subdomain, also to those that are not a
part of this site. [Only do it when you trust them all](./security.md#every-app-of-the-host-gets-the-session).
When this idgate is in use already, [give the cookie a new name as well](./configuration.md#options).

The hosts have to be under one domain. idgate does not sign people in across unrelated ones. Agents need
neither setting.

## The countries in the access log

Those who read the log on the page can see
[the country of each IP address](./configuration.md#the-country-of-an-ip-address). The database for that is
not in the image: the host downloads it, and one copy is enough for all apps of the host.
[A script and a timer for it](https://github.com/marianmeres/ip-country#deployment) are in the repository of
the package that idgate reads it with. They need a free account at IPinfo.

With the file in `/srv/ipinfo` on the host, write a `docker-compose.override.yaml` next to
`docker-compose.yaml`:

```yaml
services:
  app:
    volumes:
      - "/srv/ipinfo:/data/ipinfo:ro"
```

and into `.env`, next to `LOG_GROUPS`:

```sh
IP_COUNTRY_DB=/data/ipinfo/ipinfo_lite.mmdb
```

Then run `sh scripts/deploy.sh`. Compose adds the override by itself, and it stays yours when an upgrade
brings a new `docker-compose.yaml`.

**Mount the directory, never the file itself.** A file that is mounted alone stays the old one when the host
puts a new one in its place. The user of the container has to be able to read the file.

When nothing else on the host needs the database, it can be in `config/` instead, which the container has
already. Then there is no override, and the setting is `IP_COUNTRY_DB=/config/ipinfo_lite.mmdb`.

## One container, and what a restart costs

Never run two containers of one idgate. The codes that wait to be typed in, and the counts of the limits,
are in the memory of the process. A second one would not know a code that the first one sent.

A restart takes a few seconds, and this is what becomes of things:

| What                                      | After a restart                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| Who is signed in                          | They still are. A session is in its cookie, and nothing of it is on the server |
| Access tokens                             | They work: their hashes are in `agents.csv`                                    |
| Passwords                                 | They work: their hashes are in `passwords.csv`                                 |
| A code that was sent and not typed in yet | It is gone. The person asks for a new one                                      |
| The counts of the limits                  | They start from zero                                                           |

While idgate is away, every app that asks it answers `503`: see
[what that means](./security.md#while-idgate-is-down). Let a monitor on another host ask for
`https://example.com/id/health`.

### If one is ever not enough

This is about idgate only: an app that asks it over HTTP can run in as many copies as it needs. Several
copies of one idgate behind a load balancer are not supported. If you ever need them, this is what it
will require to implement:

- **A shared store for the codes**, such as Redis or Postgres. To count a guess and to use up a code each
  have to be one atomic step there, or two guesses at the same time get past the count. A signed cookie
  cannot take the place of the store, because a browser can send an old one again.
- **A shared store for the counts of the limits.** Until then each idgate counts for itself, and two of
  them allow twice as many tries.
- **One access log.** Each idgate writes files of its own, and
  [the screen](./configuration.md#reading-it-on-the-page) shows only those. `onAccess` can already write
  the records to one place, but the screen would have to read them from there.
- **One configuration.** [An identity source](./configuration.md#an-identity-source-of-your-own) can
  already take the people, the agents and the passwords from a database. With files, every copy has to
  change at once, or somebody who was removed still gets in at one of them. The look and the texts are
  files in any case.

The sessions need nothing new: idgates with the same `SESSION_SECRET` and the same `PUBLIC_URL` take each
other's. The stores should be optional, so that a single idgate still needs no database.

## What to back up

`config/` and `.env`. The one thing in them that cannot be made again are the ids of the people: the apps
have stored them. `log/` is there for you. idgate reads it only to
[show it on the page](./configuration.md#reading-it-on-the-page), when you turn that on, and needs nothing
that is in it.

With a new `SESSION_SECRET` everybody signs in once more, and nothing else is lost.

## Upgrade

Change `APP_IMAGE_TAG` in `.env` and run the script:

```sh
sh scripts/deploy.sh
```

When the new version cannot be pulled, the old one keeps running. To go back, write the old version into
`.env` and run the script again: there is no database to convert. Look into
[the release](https://github.com/marianmeres/idgate/releases) whether `docker-compose.yaml`,
`scripts/deploy.sh` or `.env.example` have changed, and take the new ones.

An app has the kit in a version of its own, and it need not be the same one. What has to fit is the
number of [the contract](./contract.md), which is `1`.

## In the server of an app

A site with one demino server may serve its shared idgate from there, with no container of its own. The
difference to [an idgate that belongs to one app](./embedding.md) is `cookiePath`: left at `/`, it sends
the session to every app of the host.

```ts
import { deminoCompose } from "@marianmeres/demino";
import { serve } from "@marianmeres/demino/node";
import { createIdgate } from "@marianmeres/idgate";

const idgate = createIdgate({ ...settings, publicUrl: "https://example.com/id" });
await idgate.checkWritable();
await serve(deminoCompose([idgate.app, app]), { hostname: "127.0.0.1", port: 21499 });
```

The app takes `idgate.kit`. The other apps of the site ask over HTTP, at the address of this server. They
are closed whenever it restarts, so a container of its own is better for a site that has several.

## Without Docker

The package is all that is needed, with Node 24.12 or newer:

```sh
npm install @marianmeres/idgate
node --env-file=.env node_modules/@marianmeres/idgate/dist/main.js
```

The settings are the same variables. Set `CONFIG_DIR`, and `LOG_DIR` for an access log: the image has
them set, and the program alone has not. `PORT` is `21490` unless set. Leave `HOST` as it is when the
proxy runs on the same host. Let systemd or something like it start the program again, and stop it with
`SIGTERM`: it finishes the requests in progress.
