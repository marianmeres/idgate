# The contract

An app that uses idgate has no sign-in of its own. For each request it asks idgate one
question: **who does this request belong to?** This page states the question, the answer and
what an app does with it, for an app in any language. An app in JavaScript or TypeScript can
use [the kit](#with-the-kit), which does the asking and the checking.

idgate says who somebody is. It never says what they may do: that is each app's own decision.

An app needs one setting, the **identity URL**: how its server reaches idgate, with the path
idgate is mounted at, for example `http://127.0.0.1:21499/id`. It need not be the address that
people use: [which one it is](./deploy.md#the-identity-url-of-an-app) depends on where the app
runs. An app and idgate share no secret.

## The question and the answer

```
GET <identity URL>/api/whoami
Accept: application/json
Cookie: <the request's Cookie header, when it has one>
Authorization: <the request's Authorization header, when it has one>
```

The two headers go out exactly as they came, and nothing else of the request does. An app does
not need to know the name of idgate's cookie, or what a token looks like.

The answer is a `200` with a JSON object, whoever is calling:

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

| Field       | Type                 | Meaning                                                            |
| ----------- | -------------------- | ------------------------------------------------------------------ |
| `contract`  | `1`                  | The version of this contract                                       |
| `identity`  | object or `null`     | Whom the request belongs to. `null` is nobody                      |
| `loginUrl`  | string               | Where to [send a person to sign in](#sending-a-person-to-sign-in)  |
| `logoutUrl` | string               | Where a page [signs a person out](#signing-a-person-out)           |
| `logUrl`    | string, or not there | Where the person can [read who signed in](#a-link-to-the-sign-ins) |

An identity has all of these:

| Field    | Type                    | Meaning                                                             |
| -------- | ----------------------- | ------------------------------------------------------------------- |
| `id`     | string                  | Never changes. 1 to 64 characters of `A-Z a-z 0-9 . _ -`            |
| `kind`   | `"person"` or `"agent"` | How the identity proved who it is                                   |
| `email`  | string or `null`        | A person's address, in lower case. An agent has none                |
| `name`   | string                  | For display                                                         |
| `groups` | array of strings        | Names in lower case, `[]` for none. Each app decides what they mean |

Ignore a field that is not in these tables.

## The two kinds of identity

- A **person** signed in on idgate's page, with a code sent by mail or with a password. The
  browser holds the session as a cookie.
- An **agent** is a script or an AI agent. It has no session, and shows an access token with
  every request: `Authorization: Bearer <token>`.

An agent looks like this:

```json
{
	"id": "a-example-bot",
	"kind": "agent",
	"email": null,
	"name": "Example bot",
	"groups": ["bots"]
}
```

Look at `kind` where only a person may do something, such as agreeing to terms, and answer an
agent there with your own `403`. Both kinds share one set of ids, so an id alone is enough to
tell two identities apart.

**A token goes first.** When a request shows a bearer token, the token alone decides. If it is
nobody's, the answer is `null`, even when a person's valid cookie came along. That is why an app
sends both headers and does not choose between them. An `Authorization` header of another
scheme, such as `Basic`, counts as none.

## What an app does with the answer

### Pass every `Set-Cookie` on

The answer may carry `Set-Cookie` headers: a session that is in use is renewed about once a day.
Add each of them, as it is, to the app's own answer to the browser, whatever that answer is.
Without this, people are signed out after a fixed time, however often they come.

Keep them apart. A date in a cookie has a comma in it, so several `Set-Cookie` headers that were
joined into one cannot be told apart again.

An answer of the app that depends on who is calling, or that carries such a cookie, must not be
kept by a shared cache: send it with `Cache-Control: private` or `no-store`.

### "Cannot answer" is a `503`, and never "nobody"

Only a `200` with the shape above is an answer. Everything else means that idgate cannot answer:

- no answer in time (the kit waits 3 seconds), or no connection;
- another status, a redirect included. Do not follow one: many HTTP clients drop the cookie and
  the token on the way to another origin, and what is left belongs to nobody;
- a body that is not JSON, or JSON of another shape;
- another `contract`, or a `kind` you do not know.

The app then answers `503`. If it took this for nobody, it would send people who are signed in to
sign in again, and idgate would send them straight back. It must not take it for somebody either,
such as the person it saw last.

### Ask on every request

Do not keep an answer for the next request. Somebody who is taken out of idgate, or an agent
whose token is taken back, is then nobody everywhere on their next request.

### Sending a person to sign in

Send the browser to `loginUrl` with a `return` parameter: the address to come back to,
URL-encoded.

```
https://example.com/id/?return=https%3A%2F%2Fexample.com%2Fdocs%2F%23%2Fnotes%2F7
```

- Use the app's public address, the one in the browser's address bar. A server behind a proxy may
  see another one.
- A hash is kept, but a server never sees it. A page that gets a `401` from its own server can
  build the address itself, from `loginUrl` and `location.href`.
- idgate comes back only to its own origin and to the ones its operator listed in
  `allowedOrigins`. It takes at most 2000 characters. It ignores any other address, and the
  person stays on idgate's page.

**A request with a token is never sent to sign in.** A script cannot do anything with a sign-in
page. When its token is nobody's, answer `401`.

### Signing a person out

A page of the app sends a `POST` to `logoutUrl` with the browser's credentials:

```js
await fetch(logoutUrl, { method: "POST", credentials: "include" });
```

A `200` means that the person is signed out of this browser, for every app of the site. The page
has to do this, and not the app's server. idgate takes the request only from a page of its own
origin or of `allowedOrigins`, and only the browser can drop the cookie. A link does not work: a
`GET` there is a `405`.

An agent does not sign out. Its token works until it is taken back in idgate.

### A link to the sign-ins

One sign-in covers every app of the site, so the log of it is idgate's, and so is
[the screen that shows it](./configuration.md#reading-it-on-the-page). `logUrl` is the address of that
screen, for a browser. It is in the answer only when the identity may read the log, which idgate's
operator decides. So an app shows a link when there is a `logUrl`, and asks for nothing more:

```js
if (logUrl) menu.append(link("Sign-ins", logUrl));
```

Most answers do not have it, and the ones above are among them. An idgate before this field never
sends it. The records themselves are not for the apps: no route gives them to an app's server.

## An app on another host of the site

An app under idgate's own origin, such as `https://example.com/docs/` beside
`https://example.com/id/`, needs nothing more. For an app on another host, such as
`https://app.example.com`, idgate's operator
[sets two things](./deploy.md#apps-on-other-hosts-of-the-site):

| Setting          | Example                   | Without it                                                                                   |
| ---------------- | ------------------------- | -------------------------------------------------------------------------------------------- |
| `cookieDomain`   | `example.com`             | The browser does not send the session to the app, so every person is nobody                  |
| `allowedOrigins` | `https://app.example.com` | idgate does not come back to the app after a sign-in, and its pages cannot sign a person out |

The hosts in `allowedOrigins` have to share idgate's registrable domain, which is `example.com`
here. The session cookie is `SameSite=Lax`, and a browser sends such a cookie along with a page's
own request only within one site. idgate does not sign people in across unrelated domains.

Agents need neither setting: a token works wherever it is sent.

## A page without a server

A static page can ask idgate directly, for example to greet a person by name:

```js
const res = await fetch("https://example.com/id/api/whoami", { credentials: "include" });
```

It works from idgate's own origin and from `allowedOrigins`. A page of any other origin cannot
read the answer. A page cannot send a token from another origin, since a token does not belong
in a page.

This is good for a greeting, and it protects nothing: whatever the page holds has already been
sent. An app that has something to protect asks on its server.

## What an app stores

**Store the identity's `id` beside what the identity owns or did, and never the address.** An
address changes and an id does not. If you want to show who wrote something, keep the name beside
the id, and treat it as a copy that may be old.

What keeps the apps of a site independent of each other:

1. **An app learns who is calling only through this contract.** It never reads idgate's files, or
   those of another app.
2. **An app never touches another app's data.** A link to it is fine. A shared table or a shared
   directory is not.
3. **An app can forget an identity by its id.** When somebody leaves, it can find and remove, or
   make anonymous, all that it keeps under that id.
4. **An app has no sign-in of its own.** In a site it asks the site's idgate. An app that has to
   work alone runs [idgate inside its own server](./embedding.md), and asks it the same question.

## With curl

The commands use the identity URL. The token is an example, and it is public: never let a real
idgate know it.

```sh
export IDENTITY_URL='http://127.0.0.1:21499/id'
export TOKEN='idg_example-token-that-is-public-do-not-use-it'
```

For a token:

```sh
curl -sS --max-time 3 -H "Authorization: Bearer $TOKEN" "$IDENTITY_URL/api/whoami"
```

For a cookie, copy the whole `Cookie` header of a request to the app from the browser's developer
tools. It is as good as being signed in, so do not share it. `-i` shows the `Set-Cookie` headers
as well:

```sh
curl -sS -i --max-time 3 -H "Cookie: $COOKIE" "$IDENTITY_URL/api/whoami"
```

Without either header the answer is `"identity": null`, which shows that idgate can be reached.

An agent calls an app the same way, with its token and the app's address:

```sh
curl -sS -H "Authorization: Bearer $TOKEN" https://example.com/docs/api/me
```

## With the kit

`@marianmeres/idgate/kit` asks the question, checks the answer and gives up in time. It imports
nothing, not even the rest of the package.

This is the server of an app at `https://example.com/docs/`, as a function that takes a `Request`
and gives a `Response`:

```ts
import type { IdentityAnswer } from "@marianmeres/idgate/kit";
import { createIdentityKit, loginAddress, passCookies } from "@marianmeres/idgate/kit";

const APP_URL = "https://example.com/docs/";
const kit = createIdentityKit({ url: process.env.IDENTITY_URL ?? "" });

export async function handle(req: Request): Promise<Response> {
	let answer: IdentityAnswer;
	try {
		answer = await kit.ask(req);
	} catch (err) {
		// Always an IdentityUnavailableError. It is not "nobody".
		console.error(err);
		return Response.json({ error: "identity_unavailable" }, { status: 503 });
	}
	const res = respond(req, answer);
	res.headers.set("cache-control", "no-store");
	passCookies(answer, res.headers);
	return res;
}

function respond(req: Request, answer: IdentityAnswer): Response {
	const { identity, loginUrl, logoutUrl } = answer;
	if (identity !== null) {
		const { id, kind, name } = identity;
		return Response.json({ id, kind, name, logoutUrl });
	}
	const isPage = req.headers.get("accept")?.includes("text/html");
	if (isPage && !req.headers.has("authorization")) {
		const location = loginAddress(loginUrl, APP_URL);
		return new Response(null, { status: 302, headers: { location } });
	}
	return Response.json({ error: "unauthorized", loginUrl }, { status: 401 });
}
```

It takes a person's cookie and an agent's token alike, because `ask` reads both headers of the
request. In place of a `Request`, `ask` takes its `Headers`, or the two values as an object. This
is how a server on `node:http` asks, and how to ask about one of the two alone:

```ts
await kit.ask(req.headers); // of an IncomingMessage

await kit.ask({ cookie: "idgate_1a2b3c4d=v1.…" });
// { identity: { id: "m-7k3q9x2a", kind: "person", … }, loginUrl, logoutUrl, setCookies: [] }

await kit.ask({ authorization: "Bearer idg_example-token-that-is-public-do-not-use-it" });
// { identity: { id: "a-example-bot", kind: "agent", … }, loginUrl, logoutUrl, setCookies: [] }
```

- `createIdentityKit({ url, timeoutMs, fetch })` makes a kit. `url` is the identity URL.
  `timeoutMs` is 3000 unless given, and `fetch` takes the place of the global one.
- `kit.ask(from)` gives the answer, with its `Set-Cookie` headers as the array `setCookies`. It
  rejects with `IdentityUnavailableError`, whose `cause` is the reason, and with nothing else. It
  is for a server: a browser does not let a page set the `Cookie` header.
- `passCookies(answer, headers)` adds each cookie of the answer to the headers of the app's own
  answer.
- `loginAddress(loginUrl, returnTo)` gives the address to send a browser to.
- `signOut(logoutUrl)` is for a page. It signs the person out, resolves to whether it did, and
  never rejects.

The last two work in a browser as they are. A page of the app above sends a person to sign in,
and signs a person out, like this:

```ts
import { loginAddress, signOut } from "@marianmeres/idgate/kit";

const res = await fetch("/docs/api/me");
const { loginUrl, logoutUrl } = await res.json();
if (res.status === 401) location.href = loginAddress(loginUrl, location.href);

export async function leave(): Promise<void> {
	if (await signOut(logoutUrl)) location.reload();
}
```

An app that runs [idgate inside its own server](./embedding.md) asks it through the same interface,
`IdentityKit`, without HTTP: `createIdgate(options).kit`. For the same credentials it gives the same
answer.

An app on demino does not need to write a function such as `handle`.
[`@marianmeres/idgate/demino`](./api.md#marianmeresidgatedemino) has middleware that asks, passes the
cookies on, and answers `503`, `401` and `403`.
