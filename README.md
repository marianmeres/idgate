# @marianmeres/idgate

[![NPM](https://img.shields.io/npm/v/@marianmeres/idgate)](https://www.npmjs.com/package/@marianmeres/idgate)
[![License](https://img.shields.io/npm/l/@marianmeres/idgate)](LICENSE)

Sign-in for a closed group of people and agents, shared by every app of one site.

A person types their email address, gets a code by mail and types it in. An agent, which is a
script or an AI agent, sends an access token with each request. For both, idgate answers one
question for an app: **who does this request belong to?** So no app needs a sign-in of its own.

- It says who somebody is, with a list of groups. **What they may do is each app's decision.**
- Who exists is in CSV files, or in a source of your own. Taking a row out works at once.
- There is no database. idgate stores nothing but an access log, and that only if you want one. The
  people of a group that you name [can read it on the page](./docs/configuration.md#reading-it-on-the-page).
- It has no sign-up, no sign-in with Google or the like, and no screen to manage people.
- A deployment without a mail server can turn
  [passwords](./docs/configuration.md#the-passwords) on. The operator sets them with
  `npx @marianmeres/idgate set-password`, and there is no page to change or to reset one.
- It does not sign people in across unrelated domains. The apps share a host, or a parent domain.

## Where it runs

```
one idgate for a site                       an app that works alone

https://example.com                         https://example.com
├── /id/       idgate ◀────────┐            └── /docs/       the app ──┐
├── /docs/     an app ─────────┤ asks           └── /docs/id/  idgate ◀┘ asks
└── /tickets/  another app ────┘ over HTTP                       in the same process
```

An app is written once for both. Which of the two it is, is
[one setting of the app](./docs/embedding.md).

## Installation

```sh
npm install @marianmeres/idgate
```

It needs Node 24.12 or newer.

## Quick start

Everybody who may sign in is a row in a file. Put this into `config/people.csv`, with your own
address:

```csv
id,email,name,groups
m-7k3q9x2a,jana@example.com,Jana Nová,board
```

### With the package

This is `server.mjs`. It prints the mail with the code in place of sending it:

```js
import { startServer } from "@marianmeres/idgate";

const printed = {
	name: "printed",
	async send({ to, text }) {
		console.log(`To: ${to}\n\n${text}`);
		return { externalId: "printed" };
	},
};

const server = await startServer({
	publicUrl: "http://127.0.0.1:21490/id",
	sessionSecret: process.env.SESSION_SECRET,
	configDir: "./config",
	mail: { transport: printed, from: "idgate@example.com" },
});
console.log(`Open ${server.url}/`);
```

```sh
SESSION_SECRET="$(openssl rand -hex 32)" node server.mjs
```

[The configuration](./docs/configuration.md#mail) shows how to send real mail, and
[how to do without mail](./docs/configuration.md#the-passwords).

### With Docker

Put a [version](https://github.com/marianmeres/idgate/releases) in the place of `VERSION`.
`MAIL_TRANSPORT=log` prints the mail here too:

```sh
docker run --rm -p 127.0.0.1:21490:21499 \
	-e PUBLIC_URL=http://127.0.0.1:21490/id \
	-e SESSION_SECRET="$(openssl rand -hex 32)" \
	-e MAIL_TRANSPORT=log -e SMTP_FROM=idgate@example.com \
	-v "$PWD/config:/config:ro" ghcr.io/marianmeres/idgate:VERSION
```

Then open http://127.0.0.1:21490/id/. [Deploying idgate](./docs/deploy.md) is about a real host.

## An app that uses it

The app asks through a _kit_. This one asks the site's idgate over HTTP, at the address where the
app's server reaches it:

```ts
import { createIdentityKit } from "@marianmeres/idgate/kit";

const kit = createIdentityKit({ url: "http://127.0.0.1:21499/id" });
```

An app on [demino](https://www.npmjs.com/package/@marianmeres/demino) puts `identify(kit)` in front
of its routes, and `requireIdentity` in front of those that are not for everybody:

```ts
import { demino } from "@marianmeres/demino";
// …
import {
	identify,
	identityAnswerOf,
	identityOf,
	requireIdentity,
} from "@marianmeres/idgate/demino";
// …
import { loginAddress } from "@marianmeres/idgate/kit";
// …
export function createExampleApp({ mountPath, kit }: ExampleAppOptions): Demino {
	// The logger is not for decoration. Without one, demino prints every request with its
	// headers, and the session's cookie and an agent's token are among them.
	const app = demino(mountPath, [noStore, identify(kit)], { logger: console });

	app.get("/", (req, _info, ctx) => {
		const answer = identityAnswerOf(ctx);
		const { identity, loginUrl } = answer;
		if (identity !== null) return homePage(mountPath, identity, answer);
		// … a script whose token is nobody's gets a 401 here
		const location = loginAddress(loginUrl, ctx.url.href);
		return new Response(null, { status: 302, headers: { location } });
	});

	app.get("/api/me", requireIdentity(), (_req, _info, ctx) => ({
		identity: identityOf(ctx),
	}));

	const staffOnly = requireIdentity({ kind: "person", groups: ["staff"] });
	app.get("/api/staff", staffOnly, () => ({ ok: true }));
	// …
	return app;
}
```

Keep the logger when you copy this. With `console`, or one of your own that has no `access` method,
demino prints errors only, and never
[the cookie and the token of a request](./docs/security.md#what-an-app-has-to-look-after).

The whole of it is
[`example/app.ts`](https://github.com/marianmeres/idgate/blob/HEAD/example/app.ts). An app in
another framework calls `kit.ask(request)`, and one in another language makes
[one HTTP request](./docs/contract.md).

An agent calls the app with its token, and needs no session:

```sh
export TOKEN='idg_example-token-that-is-public-do-not-use-it'
curl -sS -H "Authorization: Bearer $TOKEN" https://example.com/docs/api/me
```

## Try the whole site

In a clone of the repository, this builds the page and starts idgate with two apps on one site.
One asks over HTTP and the other in the same process:

```sh
pnpm install
pnpm run example
```

Open http://127.0.0.1:21492/app/ and sign in as `jana@example.com`. The code is printed where the
site runs, and so is her password: the example has both ways to sign in.

## Documents

| Document                                 | What is in it                                                                    |
| ---------------------------------------- | -------------------------------------------------------------------------------- |
| [Configuration](./docs/configuration.md) | Every option and variable, the people, the agents, the passwords, the look       |
| [The contract](./docs/contract.md)       | What an app asks and what it does with the answer, in any language               |
| [Inside an app](./docs/embedding.md)     | An app that works alone, and the switch to a site's idgate                       |
| [Deploying](./docs/deploy.md)            | Docker Compose, the reverse proxy, the network for the apps, upgrades            |
| [The API](./docs/api.md)                 | Everything the package exports, and every HTTP route                             |
| [Security](./docs/security.md)           | The rules idgate keeps, what they do not cover, and what to do when it leaks     |
| [Diagrams](./docs/diagrams/README.md)    | Seven pictures: the site, the two ways to run it, a visit, a request, signing in |
| [AGENTS.md](./AGENTS.md)                 | For whoever works on idgate itself: the commands, the layout, the conventions    |

## License

[MIT](LICENSE)
