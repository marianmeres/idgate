# The API

What the package exports, and what an instance answers over HTTP.

- [`@marianmeres/idgate`](#marianmeresidgate): makes and serves an instance
- [`@marianmeres/idgate/kit`](#marianmeresidgatekit): what an app asks through
- [`@marianmeres/idgate/demino`](#marianmeresidgatedemino): middleware for an app on demino
- [The HTTP routes](#the-http-routes)

An app that uses idgate needs the second entry, and the third when it is on demino. Neither loads
anything else, not even the rest of the package. An app that runs idgate inside itself needs the
first one too: [Inside an app](./embedding.md).

## `@marianmeres/idgate`

| Name                       | What it is                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| `createIdgate`             | [Makes an instance](#createidgateoptions) out of options                                          |
| `startServer`              | [Makes one and serves it](#startserveroptions-listen)                                             |
| `resolveOptions`           | [Checks options](#resolveoptionsoptions) and fills in the defaults                                |
| `resolveEnvOptions`        | [Reads environment variables](#resolveenvoptionsenv) into options                                 |
| `ENV_VARIABLES`            | The names of the variables it reads, as a list                                                    |
| `ConfigError`              | What a setting that cannot work throws. Its message names the setting                             |
| `createFileIdentities`     | [The identity source over the files](#createfileidentities-configdir-logger-)                     |
| `loadPeople`               | [Reads `people.csv`](#loadpeopleconfigdir-logger-loadagentsconfigdir-logger)                      |
| `loadAgents`               | [Reads `agents.csv`](#loadpeopleconfigdir-logger-loadagentsconfigdir-logger)                      |
| `loadPasswords`            | [Reads `passwords.csv`](#loadpeopleconfigdir-logger-loadagentsconfigdir-logger)                   |
| `newToken`                 | [Makes an access token](#newtoken-hashtokentoken)                                                 |
| `hashToken`                | [The hash of a token](#newtoken-hashtokentoken), which is all that idgate keeps of it             |
| `newPassword`              | [Makes a password](#newpassword-hashpasswordpassword)                                             |
| `hashPassword`             | [The hash of a password](#newpassword-hashpasswordpassword), which is all that idgate keeps of it |
| `normalizeEmail`           | [An address as idgate compares it](#normalizeemailtext)                                           |
| `VERSION`                  | The version of the package                                                                        |
| `CONTRACT_VERSION`         | As in [the kit](#marianmeresidgatekit)                                                            |
| `IdentityUnavailableError` | As in [the kit](#marianmeresidgatekit)                                                            |
| `IdgateOptions`            | Type: [the options](./configuration.md#options)                                                   |
| `ResolvedOptions`          | Type: the options without a gap, and what follows from `publicUrl`                                |
| `Idgate`                   | Type: [an instance](#createidgateoptions)                                                         |
| `IdgateServer`             | Type: [a server that runs](#startserveroptions-listen)                                            |
| `ListenOptions`            | Type: where it listens                                                                            |
| `IdgateLogger`             | Type: `debug`, `log`, `warn` and `error`. `console` fits                                          |
| `IdentitySource`           | Type: [an identity source](./configuration.md#an-identity-source-of-your-own)                     |
| `AccessHook`               | Type: the function `onAccess`                                                                     |
| `AccessRecord`             | Type: a record of [the access log](./configuration.md#the-access-log)                             |
| `AccessEntry`              | Type: a record without its time                                                                   |
| `BootPayload`              | Type: the answer of [`GET /api/boot`](#get-apiboot)                                               |
| `Identity`                 | Type, as in [the kit](#marianmeresidgatekit)                                                      |
| `IdentityAnswer`           | Type, as in [the kit](#marianmeresidgatekit)                                                      |
| `IdentityKit`              | Type, as in [the kit](#marianmeresidgatekit)                                                      |
| `Credentials`              | Type, as in [the kit](#marianmeresidgatekit)                                                      |

### `createIdgate(options)`

Makes an instance out of [the options](./configuration.md#options). It listens nowhere. It throws a
`ConfigError` when an option cannot work.

```ts
import { createIdgate } from "@marianmeres/idgate";
import { serve } from "@marianmeres/demino/node";

const idgate = createIdgate({
	publicUrl: "https://example.com/id",
	sessionSecret: process.env.SESSION_SECRET ?? "",
	configDir: "./config",
	logDir: "./log",
	mail: { transport, from: "idgate@example.com" },
});
await idgate.checkWritable();
const server = await serve(idgate.app, { hostname: "127.0.0.1", port: 21499 });
```

It returns an `Idgate`:

| Field             | What it is                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`             | A [demino](https://www.npmjs.com/package/@marianmeres/demino) app at the path of `publicUrl`. It is a function that takes a `Request` and gives a `Promise` of a `Response`     |
| `kit`             | An [`IdentityKit`](#marianmeresidgatekit) that asks this instance in the same process. It works whether or not `app` is served                                                  |
| `options`         | The options with their defaults, as `resolveOptions` gives them                                                                                                                 |
| `identities`      | The identity source: yours, or the one over the files                                                                                                                           |
| `checkWritable()` | Creates `logDir` when it is missing, and rejects with a `ConfigError` when nothing can be written there. Call it before you serve: without a log that works, nobody can sign in |
| `close()`         | Stops the timer that removes old files of the log, and the watching of the file of `ipCountryDb`. Nothing else is left running                                                  |

It does not check that `configDir` exists. `startServer` does.

### `startServer(options, listen?)`

Makes an instance, checks its directories and serves it. `listen` is `{ host, port }`, by default
`127.0.0.1` and `21490`. Port `0` takes a free one.

```ts
import { startServer } from "@marianmeres/idgate";

const server = await startServer(options, { port: 21499 });
console.log(server.url); // http://127.0.0.1:21499/id
await server.close();
```

It resolves to an `IdgateServer`: `url`, which is the identity URL for an app on the same machine,
`port`, and `close()`, which lets the requests in progress finish. It rejects with a `ConfigError`
when a setting cannot work, and with what listening fails with, such as `EADDRINUSE`.

It keeps the instance to itself. An app that wants its `kit` uses `createIdgate`.

### `resolveOptions(options)`

Checks options, and returns them as `ResolvedOptions`: without a gap, and with `origin`, `basePath`,
`pageUrl`, `secureCookies` and `instanceId`, which follow from `publicUrl`. It reads no file. It
throws a `ConfigError` that names the first option that cannot work.

### `resolveEnvOptions(env)`

Reads the variables of `ENV_VARIABLES` through a function. It throws a `ConfigError` that names the
variables that are missing, or the one that makes no sense.

```ts
import { resolveEnvOptions } from "@marianmeres/idgate";

const { options, mail, listen } = resolveEnvOptions((name) => process.env[name]);
```

`options` are those of `createIdgate` without `mail`. `mail` is `{ kind, from }`, where `kind` is
`smtp`, `mock` or `log`: the transport is yours to make. It is `null` with `MAIL_TRANSPORT=none`,
for an instance without mail. `listen` is `{ host, port }`.

### `createFileIdentities({ configDir, logger? })`

The identity source that an instance has when it is given none: `people.csv`, `agents.csv` and
`passwords.csv` of `configDir`, read on every call. It never rejects. A file that cannot be read
holds nobody, with a warning.

### `loadPeople(configDir, logger?)`, `loadAgents(configDir, logger?)`

Read one of the files, for a tool or a test. None ever rejects, and what is wrong with a file is a
warning. `loadPeople` resolves to a list of identities, and `loadAgents` to a list of
`{ identity, tokenHash, row }`. `loadPasswords(configDir, logger?)` reads `passwords.csv` in the
same way, and resolves to a list of `{ id, passwordHash, row }`.

```ts
import { loadPeople } from "@marianmeres/idgate";

const people = await loadPeople("./config", console);
console.log(`${people.length} people may sign in`);
```

### `newToken()`, `hashToken(token)`

`newToken` returns a new [access token](./configuration.md#access-tokens): `idg_` and 32 random bytes
as base64url. `hashToken` returns the SHA-256 of a token in lower-case hexadecimal, which is what
`agents.csv` holds and what `byTokenHash` of an identity source is asked with.

### `newPassword()`, `hashPassword(password)`

`newPassword` returns a new [password](./configuration.md#the-passwords): four groups of four letters
and digits, with 79 random bits. `hashPassword` resolves to what idgate keeps of a password: a text
that begins with `scrypt:` and has no comma, semicolon or quote in it. That is what `passwords.csv`
holds, and what `passwordHashByEmail` of an identity source gives. Every call gives another hash of
the same password, and takes some tenths of a second, on purpose.

```ts
import { hashPassword, newPassword } from "@marianmeres/idgate";

const password = newPassword();
await members.setPasswordHash(id, await hashPassword(password));
```

### `normalizeEmail(text)`

The address trimmed and in lower case, or `null` when it is not one. The addresses of an identity
source have to look like this.

## `@marianmeres/idgate/kit`

It imports nothing, and runs on a server and in a browser. [The contract](./contract.md#with-the-kit)
shows it at work.

| Name                       | What it is                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createIdentityKit`        | Makes a kit that asks over HTTP. It takes `{ url, timeoutMs, fetch }`: the identity URL, how long to wait (3000 ms), and a `fetch` of your own       |
| `loginAddress`             | `loginAddress(loginUrl, returnTo)`: the address to send a browser to, to sign in and come back                                                       |
| `signOut`                  | `signOut(logoutUrl)`: for a page. Signs the person out of this browser, and resolves to whether it did. It never rejects                             |
| `passCookies`              | `passCookies(answer, headers)`: adds every cookie of an answer to the headers of the app's own answer                                                |
| `credentialsOf`            | `credentialsOf(from)`: the `cookie` and the `authorization` of a request, of its headers, or of an object. It is how a kit reads what `ask` is given |
| `CONTRACT_VERSION`         | `1`: the `contract` that this kit understands                                                                                                        |
| `IdentityUnavailableError` | What `ask` rejects with, and nothing else. It means that idgate cannot answer, and never that somebody is nobody. `cause` says why                   |
| `IdentityKit`              | Type: `{ ask(from) }`, see below                                                                                                                     |
| `IdentityKitOptions`       | Type: what `createIdentityKit` takes                                                                                                                 |
| `IdentityAnswer`           | Type: what `ask` resolves to                                                                                                                         |
| `Identity`                 | Type: a person or an agent                                                                                                                           |
| `Credentials`              | Type: `{ cookie, authorization }`, each optional                                                                                                     |

```ts
interface IdentityKit {
	ask(
		from: Request | Headers | Credentials | null | undefined,
	): Promise<IdentityAnswer>;
}

interface IdentityAnswer {
	identity: Identity | null; // null is nobody
	loginUrl: string;
	logoutUrl: string;
	logUrl?: string; // only for a person who may read the access log
	setCookies: string[]; // pass each on to the browser
}

interface Identity {
	id: string; // never changes: store this one
	kind: "person" | "agent";
	email: string | null; // null for an agent
	name: string;
	groups: string[];
}
```

The `kit` of an instance in the same process has the same interface and gives the same answers.

## `@marianmeres/idgate/demino`

For an app on demino. It loads nothing. [The README](../README.md#an-app-that-uses-it)
has an app that uses all of it.

| Name                     | What it is                                                                                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `identify`               | `identify(kit)`: middleware that asks once for each request, and passes the cookies of the answer on. Nobody passes as well                          |
| `requireIdentity`        | `requireIdentity({ kind, groups })`: middleware that lets only somebody through, of this kind and in at least one of these groups. Both are optional |
| `identityOf`             | `identityOf(ctx)`: whom the request belongs to, or `null`                                                                                            |
| `identityAnswerOf`       | `identityAnswerOf(ctx)`: the whole answer, for its `loginUrl`, `logoutUrl` and `logUrl`                                                              |
| `RequireIdentityOptions` | Type: what `requireIdentity` takes                                                                                                                   |

`identify` goes first. Without it the other three throw, so that a mistake is a `500` and never
nobody.

A request that may not pass gets one of these answers, and does not reach the app's error handler:

| When                                            | Answer                                             |
| ----------------------------------------------- | -------------------------------------------------- |
| idgate cannot tell who is calling               | `503 { "error": "identity_unavailable" }`          |
| It is nobody                                    | `401 { "error": "unauthorized", "loginUrl": "…" }` |
| It is of another kind, or in none of the groups | `403 { "error": "forbidden" }`                     |

Give the app a logger, as in `app.logger(console)`: by itself demino prints every request
[with the cookie and the token](./security.md#what-an-app-has-to-look-after).

An answer that depends on who is calling must not be kept by a shared cache. The app says so itself,
with `Cache-Control: no-store` for example.

## The HTTP routes

Every path is under the path of `publicUrl`. With `https://example.com/id` the first one is
`https://example.com/id/health`.

| Route                       | For whom              | What it is                                                                        |
| --------------------------- | --------------------- | --------------------------------------------------------------------------------- |
| `GET /health`               | a monitor             | [Whether it runs](#get-health)                                                    |
| `GET /api/whoami`           | the apps              | [Whom a request belongs to](#get-apiwhoami)                                       |
| `POST /api/logout`          | the apps and the page | [Signs a person out](#post-apilogout)                                             |
| `GET /api/boot`             | the page              | [What the page needs](#get-apiboot)                                               |
| `POST /api/otp/request`     | the page              | [Asks for a code](#post-apiotprequest)                                            |
| `POST /api/otp/verify`      | the page              | [Signs in with it](#post-apiotpverify)                                            |
| `POST /api/password/verify` | the page              | [Signs in with a password](#post-apipasswordverify)                               |
| `GET /api/log`              | the page              | [A part of the access log](#get-apilog)                                           |
| `GET /`                     | people                | The page                                                                          |
| `GET /log`                  | people                | The page, with [the access log](./configuration.md#reading-it-on-the-page)        |
| `GET /theme.css`            | the page              | [The colours](./configuration.md#colours-and-fonts), and the deployment's own CSS |
| `GET /favicon.svg`          | the page              | The deployment's icon, or the one of the package                                  |
| `GET /public/*`             | the page              | The files of `public/` in the configuration directory                             |
| `GET /assets/*`             | the page              | The files of the build                                                            |
| `GET /<name>.<extension>`   | the page              | A file beside the page in the build                                               |

`GET /api/whoami` and `POST /api/logout` are [the contract](./contract.md) with the apps, and keep
their shape. The other routes under `/api` belong to idgate's own page and change with it.

The routes of a way to sign in are there only in an instance that has it: the two under `/api/otp`
need `mail`, and the one under `/api/password` needs `passwords`. The two of the access log need
`logGroups`. Elsewhere they are a `404`.

- An answer under `/api` is JSON, and is not to be stored.
- Every answer [tells search engines](./security.md#the-page-and-the-mail) not to list it.
- A body is a JSON object of up to 16 kB, sent as `application/json` and with its length.
- A `HEAD` works wherever a `GET` does.

### Errors

An error is `{ "error": "<text>" }` with one of these statuses:

| Status | `error`                  | Meaning                                                                                                             |
| ------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `400`  | `invalid_email`          | The address is not one                                                                                              |
| `400`  | `invalid_query`          | A parameter in the address makes no sense                                                                           |
| `400`  |                          | The body is not a JSON object                                                                                       |
| `401`  | `unauthorized`           | Nobody is signed in, and the route is for somebody who is                                                           |
| `403`  | `forbidden`              | The person who is signed in may not read this                                                                       |
| `403`  |                          | The request does not come from a page that may send it                                                              |
| `404`  | `client_missing`         | The page is not built, and only the API is there                                                                    |
| `404`  |                          | There is no such path                                                                                               |
| `405`  |                          | The path has other methods, which the header `Allow` names                                                          |
| `411`  |                          | The request does not say how long its body is                                                                       |
| `413`  |                          | The body is too long                                                                                                |
| `415`  |                          | The body is not sent as `application/json`                                                                          |
| `429`  |                          | Too many attempts. The header `Retry-After` has the seconds to wait                                                 |
| `500`  |                          | It went wrong on the server, and only its log says why. A sign-in that could not be recorded is one of these        |
| `503`  | `identities_unavailable` | [The identity source](./configuration.md#an-identity-source-of-your-own) cannot answer, so nobody can say who it is |
| `503`  | `passwords_busy`         | Too many passwords wait to be checked. The next try may pass                                                        |

Where the table has no text, it is a sentence for people and may change.

### `GET /health`

A `200` while idgate runs. The health check of the image asks for it.

```json
{ "ok": true }
```

### `GET /api/whoami`

Whom a request belongs to. The caller sends the `Cookie` and the `Authorization` header of the
request, as [the contract](./contract.md) says. A bearer token goes first, and alone decides.

The answer is a `200` whoever it is, and `identity` is `null` for nobody. It may have a `Set-Cookie`,
a renewed session, which the app passes on. For a person who has signed in:

```json
{
	"contract": 1,
	"identity": {
		"id": "m-7k3q9x2a",
		"kind": "person",
		"email": "jana@example.com",
		"name": "Jana Nová",
		"groups": ["board"]
	},
	"loginUrl": "https://example.com/id/",
	"logoutUrl": "https://example.com/id/api/logout"
}
```

For a person who may [read the access log](./configuration.md#reading-it-on-the-page) the answer also has
`logUrl`, the address where they do: `"logUrl": "https://example.com/id/log"`.

A page of idgate's own origin or of `allowedOrigins` can ask as well, with the browser's credentials.
The browser's `OPTIONS` before such a request is answered, and does not allow an `Authorization`
header.

Errors: `503`.

### `POST /api/logout`

Signs the person out of this browser: the answer removes the session cookie. It needs no body, and
is taken only from a page of idgate's own origin or of `allowedOrigins`. So it needs the `Origin`
header, which a browser sends by itself. `OPTIONS` is answered as above. A `GET` is a `405`, so a
link signs nobody out.

```json
{ "ok": true }
```

The answer is the same when nobody was signed in. Errors: `403`, `503`.

### `GET /api/boot`

What the page needs before it draws anything. It takes the address to come back to as `return`:
`GET /api/boot?return=%2Fdocs%2F`.

```json
{
	"version": "0.1.0",
	"languages": ["en", "sk"],
	"defaultLanguage": "en",
	"messages": { "en": { "app.title": "Example club" }, "sk": {} },
	"signInWith": ["code", "password"],
	"otp": { "codeLength": 6, "resendCooldownSeconds": 30 },
	"supportEmail": "help@example.com",
	"mainSiteUrl": "https://example.com/",
	"logo": { "light": "public/logo.svg", "dark": "public/logo-dark.svg" },
	"identity": null,
	"redirect": "https://example.com/docs/"
}
```

- `messages` are the deployment's own texts, by language.
- `signInWith` is what a person may sign in with here: `code` in an instance that has mail, and
  `password` where [`passwords`](./configuration.md#the-passwords) is on. The page starts with the
  first one. `otp` is about the codes, and means nothing without them.
- `logo` has addresses that start from the page, and is `null` without a logo. So is its `dark`.
- `identity` is the person who is signed in. It is never an agent: this route and the next three look
  at the cookie only.
- `logUrl` is there only when that person may read the access log, as in
  [`GET /api/whoami`](#get-apiwhoami).
- `redirect` is where to go once somebody is signed in: the `return`, when
  [it is an address to go to](./security.md#where-idgate-sends-a-browser), or `null`.

Errors: `503`.

### `POST /api/otp/request`

Asks for a code: `{ "email": "jana@example.com", "lang": "en" }`. `lang` is the language of the mail,
and may be left out.

```json
{ "ok": true }
```

The answer is the same for an address that is nobody's, and takes the same time. It sets a cookie
that ties the code to this browser. A new request replaces the code before it. The mail goes out
after the answer.

It is taken only from idgate's own page. Errors: `400 invalid_email`, `403`, `429`, `500`, `503`.

### `POST /api/otp/verify`

Signs in: `{ "email": "jana@example.com", "code": "123456" }`. When the code is right, the answer sets
the session cookie:

```json
{
	"ok": true,
	"identity": {
		"id": "m-7k3q9x2a",
		"kind": "person",
		"email": "jana@example.com",
		"name": "Jana Nová",
		"groups": ["board"]
	}
}
```

It also has `logUrl` when the person may read the access log, as in [`GET /api/boot`](#get-apiboot).

Otherwise it is a `401`, whatever the reason. It says how many attempts the code has left, `0` when
there is no code to try:

```json
{ "ok": false, "attemptsRemaining": 4 }
```

It is taken only from idgate's own page. Errors: `403`, `429`, `500`, `503`.

### `POST /api/password/verify`

Signs in with a password: `{ "email": "jana@example.com", "password": "…" }`. It is there only where
[`passwords`](./configuration.md#the-passwords) is on. When the two go together, the answer sets the
session cookie:

```json
{
	"ok": true,
	"identity": {
		"id": "m-7k3q9x2a",
		"kind": "person",
		"email": "jana@example.com",
		"name": "Jana Nová",
		"groups": ["board"]
	}
}
```

It also has `logUrl` when the person may read the access log, as in [`GET /api/boot`](#get-apiboot).

Otherwise it is a `401`, and says no more:

```json
{ "ok": false }
```

The answer is the same for a wrong password, for a person who has none and for an address that is
nobody's, and takes the same time. A try is counted against
[the limits](./security.md#passwords) before the password is looked at, right or wrong.

It is taken only from idgate's own page. Errors: `400 invalid_email`, `403`, `429`, `500`, `503`.

### `GET /api/log`

Some records of [the access log](./configuration.md#the-access-log), the newest first. It is there only in
an instance that has [`logGroups`](./configuration.md#reading-it-on-the-page), for a person who is signed
in and is in one of them. It looks at the cookie only, so an access token opens nothing.

`GET /api/log?kind=login_ok,otp_unknown&limit=2`:

```json
{
	"records": [
		{
			"time": "2026-12-18T12:00:00.000Z",
			"event": "login_ok",
			"email": "jana@example.com",
			"ip": "198.51.100.10",
			"id": "m-7k3q9x2a",
			"method": "code",
			"name": "Jana Nová"
		},
		{
			"time": "2026-12-18T12:00:00.000Z",
			"event": "otp_requested",
			"email": "jnaa@example.com",
			"ip": "198.51.100.10",
			"known": false
		}
	],
	"next": "2026-12:122"
}
```

A record is as it was written, but for `name` and `country`:

- `name` is what the person is called today. It is there when the `id` of the record is still a person's, or
  its address when the record has no `id`.
- `country` is the country of the `ip`, as two capital letters: `"country": "SK"`. It is there only in an
  instance that has [`ipCountryDb`](./configuration.md#the-country-of-an-ip-address), and only when the
  database knows it.

| Parameter | What it is                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `q`       | A text of up to 254 characters that the address, the id or the IP address has in it. Letter case does not matter               |
| `kind`    | Events, separated by commas. Besides those of the log there is `otp_unknown`: a code was asked for with an address of nobody's |
| `limit`   | How many records at most, 1 to 100, and 50 unless it is said                                                                   |
| `before`  | The `next` of the answer before, for older records                                                                             |

`next` is `null` when nothing older is there. **An answer can have fewer records than `limit`, or none,
and still have a `next`**: one request looks through 4 MiB of the files at most, and the next one goes on
from there.

Errors: `400 invalid_query`, `401`, `403`, `500`, `503`.
