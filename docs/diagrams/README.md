# Diagrams

Seven pictures of how idgate works: where it runs, how an app and idgate talk to each other, and how
somebody gets in.

Each picture is a `.png` that is made from the Mermaid source of the same name, a `.mmd`. The comment
at the top of a source says which files it was drawn from. The rules themselves are in
[the documents](../../README.md#documents), and where a picture and a document differ, the document
is right.

The numbers in the pictures, such as 30 days or 5 an hour, are the defaults.
[The configuration](../configuration.md#options) says how to change them.

| #   | Diagram                                          | The question it answers                                        |
| --- | ------------------------------------------------ | -------------------------------------------------------------- |
| 1   | [The site](#1-the-site)                          | Who talks to whom, and where is everything kept?               |
| 2   | [Two ways to run](#2-two-ways-to-run)            | One idgate for a site or one inside an app: what is different? |
| 3   | [The first visit](#3-the-first-visit)            | How does a person get from an app to idgate and back?          |
| 4   | [A request to an app](#4-a-request-to-an-app)    | What does an app do with the answer?                           |
| 5   | [Who is calling](#5-who-is-calling)              | How does idgate find out whom a request belongs to?            |
| 6   | [With a code](#6-signing-in-with-a-code)         | How do an address and a code become a session?                 |
| 7   | [With a password](#7-signing-in-with-a-password) | And how do an address and a password?                          |

Whoever writes an app needs 2, 3 and 4. Whoever runs idgate needs 1, and 5 to 7 are its inside.

The colours mean the same in every flowchart:

| Colour           | Meaning                                                         |
| ---------------- | --------------------------------------------------------------- |
| Blue             | idgate                                                          |
| Violet           | an app that uses it                                             |
| Grey             | what is around them: people, agents, the proxy, the mail server |
| Amber            | files on the host                                               |
| White, six-sided | a question                                                      |
| Green            | the good end                                                    |
| Red              | a refusal, or nobody                                            |

## 1. The site

![People and agents reach the apps and idgate through the reverse proxy; the apps ask idgate directly who is calling; idgate reads its files, appends to its log and sends mail](./01-site-overview.png)

Source: [01-site-overview.mmd](./01-site-overview.mmd)

The apps of a site have no sign-in of their own. Each asks the one idgate who is calling, on every
request, and goes straight to it and not through the proxy. An app on another host is the exception:
it asks at the public address.

There is no database. All that idgate knows is in one of these places:

| What                                   | Where it is                         | How long                          |
| -------------------------------------- | ----------------------------------- | --------------------------------- |
| Who is signed in                       | A cookie in the person's browser    | 30 days, renewed while it is used |
| Who exists, their tokens and passwords | `config/`. Of the secrets, a hash   | Until the operator edits the file |
| Codes not typed in yet, and the limits | The memory of the process           | Until used, expired or a restart  |
| Who signed in, and from where          | `log/`, when there is an access log | 12 months                         |

That is why a restart signs nobody out, and why there must never be two processes of one idgate. An
[identity source](../configuration.md#an-identity-source-of-your-own) can take the place of the CSV
files.

More: [deploying idgate](../deploy.md).

## 2. Two ways to run

![The same app with one of two kits: one asks the site's idgate over HTTP, the other an idgate in the app's own process; both give the same answer](./02-two-ways-to-run.png)

Source: [02-two-ways-to-run.mmd](./02-two-ways-to-run.mmd)

An app is written against one interface, `IdentityKit`, and one setting decides what is behind it. So
an app can begin alone and become a part of a site later, with no change to its code.

What does have to be right for that switch are **the ids**. The app has stored them beside what its
people own, so the site's files need the same id for the same person.

More: [idgate inside an app](../embedding.md), and
[the switch](../embedding.md#switching-to-a-sites-idgate).

## 3. The first visit

![A person opens an app, is sent to idgate, signs in, comes back, and opens another app without signing in again](./03-first-visit.png)

Source: [03-first-visit.mmd](./03-first-visit.mmd)

- **The app never sees the sign-in**, neither the code nor the password. It sends the browser away,
  and gets it back with a cookie that it passes on to idgate and does not read.
- **The second app asks the same question** and gets a person at once. The browser sends the cookie to
  every app of the host, which is all that a shared sign-in is.
- **The way back is checked by idgate**, because anybody can write a link. It goes only to its own
  origin and to those in `allowedOrigins`.
- In step 4 an app may also answer `401`, and its page goes to sign in by itself. Then the hash of the
  address is kept, which a server never sees.

The proxy is not drawn: what the browser asks for goes through it, and what the apps ask idgate does not.

More: [sending a person to sign in](../contract.md#sending-a-person-to-sign-in).

## 4. A request to an app

![What an app does on each request: ask idgate, answer 503 without an answer, pass the cookies on, and then run the route or answer 403, 401 or 302](./04-request-to-an-app.png)

Source: [04-request-to-an-app.mmd](./04-request-to-an-app.mmd)

- **"Cannot answer" and "nobody" are two things.** An app that took the first for the second would
  send people who are signed in to sign in again.
- **idgate says who, and the app says what they may do.** `groups` are only names to idgate.
- **The cookies go out with every answer**, also with a `401` or a `403`. Without them a session ends
  after 30 days, however often the person comes.
- **Nothing is kept for the next request.** So somebody who is taken out of idgate is out everywhere.

The picture is of a route that is not for everybody. One that is runs for nobody as well. The 3 seconds
are those of the kit that asks over HTTP. `@marianmeres/idgate/demino` does all of this but the `302`.

More: [the contract](../contract.md#what-an-app-does-with-the-answer).

## 5. Who is calling

![A bearer token decides alone; without one the session cookie is checked for its signature, its age and whether its id is still a person's](./05-who-is-calling.png)

Source: [05-who-is-calling.mmd](./05-who-is-calling.mmd)

This is what happens inside `api/whoami`, and inside the kit of an idgate in the same process.

- **A token goes first and decides alone.** A request that shows a wrong one is nobody's, even when a
  person's cookie came with it.
- **The files are read each time.** Taking out a row ends the access of a person or an agent on their
  next request, although no list of sessions exists.
- **A session moves on while it is used.** Once it is more than a day old, the answer carries a fresh
  cookie. This is the `Set-Cookie` that an app has to pass on.

Not drawn: an identity source of your own that fails. The answer is then a `503`, and never nobody.

More: [sessions](../security.md#sessions) and [access tokens](../security.md#access-tokens).

## 6. Signing in with a code

![The two requests of a sign-in with a code: asking for one, which goes out by mail, and signing in with it](./06-sign-in-with-a-code.png)

Source: [06-sign-in-with-a-code.mmd](./06-sign-in-with-a-code.mmd)

- **A code belongs to one browser.** It is kept under a random nonce, and only the browser that asked
  has the nonce, in a cookie. Whoever knows just the address can neither try the code nor use it up.
- **Nothing tells whether an address is known.** A code is made for any address, and the answer does
  not wait for the mail. Only the access log has the truth, as `known`.
- **No sign-in without its record.** When the access log cannot take it, the answer is a `500` and no
  session begins.

More: [signing in](../security.md#signing-in).

## 7. Signing in with a password

![The operator sets a password; the person signs in with one request, which does the same work for every address](./07-sign-in-with-a-password.png)

Source: [07-sign-in-with-a-password.mmd](./07-sign-in-with-a-password.mmd)

A deployment has this way only with `passwords` on: beside the code, or in its place where there is no
mail server. It ends in the same session.

- **Only the operator sets a password**, so there is no page to change or reset one, and none to attack.
- **The same work for every address**, whether it is a person's and whether they have a password. The
  page says only that it was wrong, and the access log says why.
- **One check at a time.** It is slow on purpose, so a flood of guesses holds up signing in with a
  password and not the apps, which go on asking who is calling.

More: [passwords](../security.md#passwords).

## Changing a diagram

Edit the `.mmd`, make the picture again, look at it, and commit both:

```sh
sh docs/diagrams/render.sh                 # every diagram
sh docs/diagrams/render.sh 03-*.mmd        # some of them
```

It needs Node and a Chrome. The script runs `mermaid-cli` with `npx`, in a version that it names, and
with the Chrome that is installed. Where that is not the one of macOS, `PUPPETEER_EXECUTABLE_PATH` says
where it is.

What keeps a picture readable:

- **Narrow.** A page makes a wide picture smaller, and the text in it too. These are at most 1100 px
  wide, before the script doubles that. Break a line with `<br/>`, and go from top to bottom.
- **Labels of arrows broken by hand.** In a flowchart Mermaid breaks them at 200 px, wherever that is.
- **Titles of groups shorter than what is in them**, or Mermaid makes the group wider.
