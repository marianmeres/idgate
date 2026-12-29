# Inside an app

An app that uses idgate has no sign-in of its own. In a site it asks the site's idgate. An app that
has to work alone runs an idgate inside its own server, and asks that one. The rest of the app is the
same, so an app can be both, and one setting says which.

This page builds such an app, at `https://example.com/docs/`. Alone, its idgate is at
`https://example.com/docs/id/`.

- [The app](#the-app)
- [The server](#the-server)
- [The page of the app](#the-page-of-the-app)
- [The settings that matter here](#the-settings-that-matter-here)
- [One configuration directory](#one-configuration-directory)
- [The sign-ins in the app's log](#the-sign-ins-in-the-apps-log)
- [Switching to a site's idgate](#switching-to-a-sites-idgate)

## The app

The app is given a kit, and does not know which idgate is behind it. This is `app.ts`:

```ts
import { demino } from "@marianmeres/demino";
import { identify, identityOf, requireIdentity } from "@marianmeres/idgate/demino";
import type { IdentityKit } from "@marianmeres/idgate/kit";

export function createApp(kit: IdentityKit) {
	// Without a logger of its own, demino prints every request with its headers.
	const app = demino("/docs", [identify(kit)], { logger: console });

	app.get("/api/me", requireIdentity(), (_req, _info, ctx) => {
		ctx.headers.set("cache-control", "no-store");
		return identityOf(ctx);
	});

	// … the routes of the app, and its page

	return app;
}
```

The logger matters. By itself demino prints a line for every request, with the `Cookie` and the
`Authorization` header in it, and either one is as good as being signed in. With `console`, or a logger
of yours that has no `access` method, it prints errors only.

An app that is not on demino calls `kit.ask(request)` for each request, and does with the answer what
[the contract](./contract.md#what-an-app-does-with-the-answer) says.

## The server

This is `server.ts`. With an `IDENTITY_URL` the app asks that idgate. Without one it makes its own,
and serves it beside itself:

```ts
import process from "node:process";
import { deminoCompose } from "@marianmeres/demino";
import { serve } from "@marianmeres/demino/node";
import type { Idgate } from "@marianmeres/idgate";
import { createIdentityKit } from "@marianmeres/idgate/kit";
import { createNodemailerTransport, resolveSmtpOptions } from "@marianmeres/send-email";
import { createApp } from "./app.ts";
import { appLog } from "./log.ts";

const env = (name: string) => process.env[name];

async function createOwnIdgate(): Promise<Idgate> {
	// Loaded only when it is needed.
	const { createIdgate } = await import("@marianmeres/idgate");
	return createIdgate({
		publicUrl: "https://example.com/docs/id",
		cookiePath: "/docs",
		sessionSecret: env("SESSION_SECRET") ?? "",
		configDir: "./config",
		mail: {
			transport: createNodemailerTransport(resolveSmtpOptions(env)),
			from: "docs@example.com",
		},
		onAccess: (record) => appLog.append(record),
	});
}

const identityUrl = env("IDENTITY_URL");
const idgate = identityUrl ? null : await createOwnIdgate();
const kit = idgate?.kit ?? createIdentityKit({ url: identityUrl ?? "" });

const app = createApp(kit);
const site = idgate ? deminoCompose([app, idgate.app]) : app;
const server = await serve(site, { hostname: "127.0.0.1", port: Number(env("PORT")) });

process.once("SIGTERM", async () => {
	await server.shutdown();
	await idgate?.close();
	process.exit(0);
});
```

`deminoCompose` gives a request to the app whose path fits best: `/docs/id/…` goes to idgate, and the
rest of `/docs/…` to the app. The order in the list does not matter. The middleware of the app does not
run for idgate's routes.

With an idgate inside it, run the app as one process, and not as several behind a load balancer: the
codes that wait to be typed in, and the counts of the limits, are
[in the memory of that process](./deploy.md#one-container-and-what-a-restart-costs). An app that asks
an idgate elsewhere, with `IDENTITY_URL`, has no such limit.

A server that is not demino can serve idgate too. `idgate.app` is a function that takes a `Request` and
gives a `Response`. Send it everything under its path, and give it the address of the connection as the
second argument, or set `clientIpHeader`. Without either, all visitors share
[the limits](./security.md#signing-in) of one address:

```ts
await idgate.app(request, { remoteAddr: { hostname: ip, port } });
```

## The page of the app

The app has no sign-in screen. When its API answers `401`, the page goes to idgate, with its own
address to come back to:

```ts
import { loginAddress } from "@marianmeres/idgate/kit";

const res = await fetch("/docs/api/me");
if (res.status === 401) {
	const { loginUrl } = await res.json();
	location.href = loginAddress(loginUrl, location.href);
}
```

`location.href` has the hash, which a server never sees, so the person comes back to the same view. The
kit runs in a browser as it is.

A `503` means that idgate cannot answer. The page then says so and offers to try again. It never sends
anybody to sign in for it.

## The settings that matter here

All of [the options](./configuration.md#options) work as in a site. These are different inside an app:

| Option           | Inside an app                                                                                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publicUrl`      | The public address of the app, and a path below it: `https://example.com/docs/id`                                                                                       |
| `cookiePath`     | The path of the app: `/docs`. The browser then sends the session to this app and to no other one on the host. It is `/` unless set, and stays so for an app at the root |
| `sessionSecret`  | One of its own. Keep it as you keep the other secrets of the app                                                                                                        |
| `clientIpHeader` | The header in which the reverse proxy puts the visitor's address, when there is one                                                                                     |
| `mail`           | The transport that the app sends its other mail with. An app that sends none leaves it out, and turns [`passwords`](./configuration.md#the-passwords) on                |
| `mainSiteUrl`    | Where the page of idgate links back to, such as `https://example.com/docs/`                                                                                             |

`createIdgate` never reads the environment, so the names of your variables are your own.

On your own machine `publicUrl` is `http://localhost:<port>/docs/id`. It has to be the address that
is in the browser, or idgate refuses the sign-in: it takes a form only from its own origin.

## One configuration directory

`configDir` may be the app's own directory. idgate reads `people.csv`, `agents.csv`, `passwords.csv`,
`theme.css`, `lang/` and `public/` there, and nothing else:

```
config/
├── docs.json        the app's own
├── people.csv
├── agents.csv
├── passwords.csv    when people sign in with a password
├── theme.css        for the page of idgate, and for the app if it wants it
├── lang/en.json     the texts of both: idgate ignores the names that it does not know
└── public/          any visitor can fetch this, at /docs/id/public/
```

`npx @marianmeres/idgate set-password <email> --config ./config`, in the directory of the app, gives a
person of `people.csv` [a password](./configuration.md#the-passwords). The app needs no script of its own
for that.

Do not keep anything in `public/` that is not for everybody. The people may also come from the app's
database, through [an identity source](./configuration.md#an-identity-source-of-your-own).

## The sign-ins in the app's log

`onAccess` is handed a record when a code is asked for, when somebody signs in or fails to, and when
somebody signs out: [the fields](./configuration.md#the-access-log). An app that has a log of its own
keeps them there, and leaves `logDir` out.

idgate waits for the function, and a session begins only when it is done without an error. So a
sign-in that the app could not write down does not happen. Let the function throw when it fails, and
do not let it hang.

**An app without such a log** can leave it to idgate. With `logDir` and `logGroups` the page of idgate has
[a screen with the sign-ins](./configuration.md#reading-it-on-the-page), at
`https://example.com/docs/id/log`, for the people of the groups that you name:

```ts
createIdgate({ ...options, logDir: "./log", logGroups: ["board"] });
```

The kit's answer about such a person has the address of that screen as `logUrl`, for a link in the app.

## Switching to a site's idgate

Later the app becomes a part of a site that has an idgate, at `https://example.com/id/`. Set one
variable, and start the app again:

```sh
IDENTITY_URL=http://127.0.0.1:21499/id
```

It is [the address at which the app's server reaches idgate](./deploy.md#the-identity-url-of-an-app),
and need not be the public one. The app then runs no idgate, sends no code and has no people of its own.

What has to be right in the site before that:

- **The ids are the same.** The app has stored the ids of its people beside what they own. The site's
  `people.csv` has to have the same id for the same person, or their things belong to nobody, or to
  somebody else. The same holds for `agents.csv`: copy the rows, and the tokens go on working.
- **The groups are there** that the app asks for.
- **The passwords come along**, when the app had them. The site's idgate has `passwords` on, and the
  rows of `passwords.csv` with the same ids: a hash works wherever it is.
- **The sign-ins are in the site's log** from then on. Nobody calls the app's `onAccess` any more, so a
  screen of the app that showed them has no new ones. The operator of the site can turn on
  [the one of idgate](./configuration.md#reading-it-on-the-page), and the app links to it when the answer
  has a [`logUrl`](./contract.md#a-link-to-the-sign-ins).
- An app on another host than idgate needs
  [two settings of the site's idgate](./deploy.md#apps-on-other-hosts-of-the-site).

People sign in once more, because a session is good only for the idgate that began it.
