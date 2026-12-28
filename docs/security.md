# Security

idgate is made for a closed group: the members of a club, a team, and the scripts that work for them.
This page says what it does to know who is calling, what that does not cover, and what to do when
something has leaked.

- [Signing in](#signing-in)
- [Passwords](#passwords)
- [Sessions](#sessions)
- [Every app of the host gets the session](#every-app-of-the-host-gets-the-session)
- [Access tokens](#access-tokens)
- [Where idgate sends a browser](#where-idgate-sends-a-browser)
- [Which requests are taken](#which-requests-are-taken)
- [The page and the mail](#the-page-and-the-mail)
- [The access log on the page](#the-access-log-on-the-page)
- [What the apps are told](#what-the-apps-are-told)
- [What an app has to look after](#what-an-app-has-to-look-after)
- [While idgate is down](#while-idgate-is-down)
- [The files of a deployment](#the-files-of-a-deployment)
- [When something has leaked](#when-something-has-leaked)
- [What idgate does not do](#what-idgate-does-not-do)

## Signing in

- **It never says whether an address is known.** For an address that is nobody's there is the same
  answer, after the same work and in the same time, with the same limits and the same line in the log. The
  mail goes out after the answer, and only to a person.
- **A code works once**, for 10 minutes, for the address it was asked for, and in the browser that asked
  for it. Five wrong guesses use it up. Somebody who only knows an address can neither try the codes of
  its owner nor use them up.
- **The attempts are limited**: 5 codes an hour for each email address, with 30 seconds between two, 20
  codes an hour for each client address, and 30 tries. What is over a limit gets a `429`.
- An attempt is counted before the code is compared, and the comparison takes the same time wherever the
  two differ.
- An address that a mail header could read as more than one address is refused.

All these numbers [can be set](./configuration.md#options). Behind a proxy the limits for each client
address need [`CLIENT_IP_HEADER`](./deploy.md#the-reverse-proxy). idgate reads the visitor's address from
that one header, or from the connection, and from nothing else that a visitor could send.

Whoever can read somebody's mail can sign in as them. That is so for every sign-in by mail.

## Passwords

Nobody has a password unless [`passwords`](./configuration.md#the-passwords) is on. A password is
another way to sign in, beside the code or in its place. It is never a second factor: where both
are on, either one alone lets a person in.

- **Only the operator sets one.** There is no page to choose, change or reset a password, so there
  is none to attack, and no mail that takes an account over.
- **idgate keeps a hash, never the password**: scrypt with a salt of its own for each, which takes
  32 MiB and some tenths of a second for one try. Whoever has the hashes pays that for every guess
  at every person.
- **It never says who has a password.** The page looks the same for every address. A wrong password,
  a person without one and an address that is nobody's get the same answer, after the same hash and
  in the same time. Only the access log tells them apart.
- **The tries are limited**: 5 an hour for each email address, right or wrong, and 30 an hour for
  each client address. A try is counted before the password is looked at, and the comparison takes
  the same time wherever the two differ.
- **One password is checked at a time.** A check is heavy on purpose. Sixteen may wait for their
  turn, and what comes on top of them gets a `503`. So a flood of guesses slows down signing in with
  a password, and nothing else: the apps go on asking who is calling.
- A password is never logged: not by the program, not in the access log, and not in a warning about
  a row of the file.

A password that a command makes has 79 random bits, and is found neither by trying it on the page
nor from its hash. One that a person chose is as good as the choice. Five tries an hour are 120 a
day, which is enough for a password that many people have. And whoever gets `passwords.csv` can try
words against it far faster. So hand out the ones that a command makes, where you can.

Somebody who knows a person's address can use up that person's five tries, hour after hour, and so
keep them from signing in with a password. With mail, the person still gets in with a code. That is
the price of a limit for each address, and without it a password could be guessed at from many
client addresses at once.

## Sessions

A session is a signed text in a cookie. It has the id of the person, when it began and when it ends, and
which idgate it is for. On every request idgate checks the signature, the time, that it is its own, and
that the id is still a person's. **Somebody who is taken out of the people is out at once, everywhere.**

The cookie is `HttpOnly`, so no script of a page can read it. It is `SameSite=Lax`, and `Secure` unless the
public address is `http:` on the same machine. It lasts 30 days, and is renewed while it is used.

**Nothing about a session is stored on the server.** That is why a restart signs nobody out, and it has a
price:

- There is no "sign out everywhere". Signing out takes the cookie out of this browser, and no more.
- A copy of the cookie, from a stolen laptop for example, goes on working after its owner has signed out.
  Do not count on the 30 days: whoever uses the copy gets it renewed too. What ends it is taking the person
  out of the people, or a new `SESSION_SECRET`, which signs everybody out.

When one person's session has to end now, take their row out, and see
[what to do next](#a-session-cookie).

## Every app of the host gets the session

The browser sends the session cookie to every app of the host, which is how they share one sign-in. An
app needs the cookie to ask idgate who is calling. With it, the app could also ask any other app of the
site for anything, **as that person**.

So put only apps that you trust on the host, and none that runs what its visitors upload. This holds for
the whole host and not only for the apps that use idgate. With `cookieDomain` it holds for every subdomain
of that domain.

`cookiePath` keeps the cookie to one path, which is what [an app with idgate inside](./embedding.md) does.
It is there for order and not for protection: a page of the same host, under another path, can still send
requests to the app, and the browser adds the cookie.

## Access tokens

- **Whoever holds a token is the agent**, in every app of the site, until the token is taken back. Treat it
  as a password: not in a repository, not in a chat, not in an address.
- idgate keeps only the SHA-256 hash of a token. A token that idgate makes has 32 random bytes, so nobody
  finds it from the hash. It never logs a token, and hands an identity source the hash only.
- **To take one back**, take its row out of `agents.csv`. It is nobody's on the next request.
- A request that shows a token is answered from the token alone. When it is nobody's, the request is
  nobody's, even when a person's cookie came with it.
- A token gives an agent and never a person. A session gives a person and never an agent. The page of idgate
  looks at the cookie only, so nobody signs in or out with a token.
- There is no limit on wrong tokens, because a random one cannot be guessed. When you bring tokens of your
  own, make sure that is true of them.

Tokens that idgate makes begin with `idg_`, so that a scanner for leaked secrets can look for them. An
agent gets a token and an id of its own. Then the log of an app says which one it was, and one can be taken
back without the others.

## Where idgate sends a browser

After a sign-in idgate goes back to the address in `return`, which anybody can write into a link. It goes
there only when the address is a path that starts with one `/`, or a whole `http:` or `https:` address, and
its origin is idgate's own or one of `allowedOrigins`. It is at most 2000 characters, with no user name, no
password, no backslash and no control character. Any other address is ignored, and the person stays on the
page of idgate.

So a link to your idgate cannot be used to send people to a site of somebody else.

## Which requests are taken

- Asking for a code and signing in are taken only from idgate's own page, by the `Origin` header.
- Signing out is taken from there and from `allowedOrigins`. It has to be a `POST`, so a link or a picture
  signs nobody out.
- `api/whoami` can be read by a page of idgate's origin or of `allowedOrigins`. A page of another origin
  gets no leave to read the answer.
- **`api/whoami` has no limit of its own.** The apps ask it on every request, and it cannot tell their
  visitors apart. A site that wants one for the outside puts it into
  [the reverse proxy](./deploy.md#the-reverse-proxy). The apps do not go through that.

## The page and the mail

- The page loads scripts, styles, fonts and pictures only from idgate, runs no script inside the page, and
  cannot be shown in a frame of another site. A content security policy says so to the browser.
- A name, a title or any other text of a deployment is shown as text. HTML in it is not markup, neither on
  the page nor in the mail.
- The answers with somebody's data are not to be stored by a browser or a proxy.
- Every answer has `X-Robots-Tag: noindex, nofollow`, so the sign-in page is in no search result. Leave
  the path out of the `Disallow` rules of the site's `robots.txt`: a search engine that may not fetch the
  page does not see the header, and can list the bare address when something links to it.

## The access log on the page

Nobody can read [the access log](./configuration.md#reading-it-on-the-page) over the web until `logGroups`
names a group. Think of these before you do:

- **It lists everybody**: the address and the IP address of each person who signed in, and whatever
  strangers typed in place of an address.
- **Whoever can read the mail of one person in the group can read all of it**, because they can sign in as
  that person. So keep the group small. Its people need no other right, and it can be a group that no app
  asks for.
- **Every app of the host gets the session of such a person** when they open it, and
  [could ask for the log with it](#every-app-of-the-host-gets-the-session). That is one more reason to have
  only apps there that you trust.
- **Only the session of a person opens it.** An access token does not, whatever groups its agent is in. A
  page of another origin gets no leave to read the answer, not even one of `allowedOrigins`.
- The answer is not to be stored by a browser or a proxy. The address of the screen is no secret: whoever
  may not read the log gets the page there, and no record.
- What a stranger typed is shown as text, and never as markup.
- One request looks through 4 MiB of the files at most, so a search does not keep the server busy.
- **[The country of an IP address](./configuration.md#the-country-of-an-ip-address) is looked up in a file on
  the server.** No address goes to anybody else for it. The country is a guess, so do not take it for a proof
  of who somebody was.
- **Reading it is not recorded.** The log says who signed in, and not who looked.

## What the apps are told

- **No secret is shared between an app and idgate.** The cookie or the token is the proof, and the answer
  has only what its holder may know about themselves.
- idgate says who somebody is and which groups they are in. **What they may do is decided by each app.** An
  app that forgets to ask is open.
- An app asks on every request and keeps no answer, so a change in the files counts at once.
- The answer is the same over HTTP and in the same process.

The apps ask over plain HTTP on the same host, or in a Docker network of their own. An app on another host
has to use the `https:` address: the cookies and the tokens of everybody go that way.

## What an app has to look after

- **It never logs the `Cookie` and the `Authorization` header of a request.** Whoever reads such a log can
  be any person and any agent in it. Look at what your framework does by itself: demino prints every request
  with its headers, unless [the app has a logger of its own](./embedding.md#the-app).
- **It checks the `Origin` header of a request that changes something**, when it shares a domain with other
  apps. The cookie is `SameSite=Lax`, so a page of an unrelated site cannot make a browser send a `POST`
  with it. A page of a subdomain can.
- **It answers `503` when idgate cannot answer**, and never takes that for nobody or for somebody.
- **It does not let a shared cache keep an answer** that depends on who is calling.

[The contract](./contract.md#what-an-app-does-with-the-answer) has the rest.

## While idgate is down

Every app that asks it is closed. An app cannot tell who is calling, so it answers `503`, and lets nobody
in and sends nobody to sign in. That is on purpose: an app that went on with what it knew last would also
let in those who have been taken out.

It is the price of one sign-in for a site. An app that has to work when nothing else does, runs
[an idgate inside itself](./embedding.md).

The same happens when idgate runs and its identity source cannot answer, a database for example. It never
takes that for "nobody".

## The files of a deployment

- **Nobody but the operator should read `config/`.** `people.csv` has the addresses of everybody. idgate
  serves only `config/public/`, so make sure that no other web server has the directory in its reach.
  In a container, [run it as the owner](./deploy.md#the-user-of-the-container), and the files can be
  closed to everybody else on the host.
- **`agents.csv` must not be readable by a visitor.** A random token cannot be found from its hash, but the
  file says which agents there are and what they may do. And a token of your own that is short, or a word,
  can be found by trying.
- **`passwords.csv` is for the operator alone.** Its hashes are slow to try, and a password that
  somebody chose can still be found from one. When a copy gets out, treat every password in it
  [as leaked](#a-password).
- **Whoever can write `config/` can be anybody.** A row with their own address and somebody else's id is
  enough. Protect it as you protect the server.
- `.env` has the `SESSION_SECRET` and the password of the mail server.
- The access log has addresses of people, and where they came from. `LOG_RETENTION_MONTHS` says how long it
  is kept, and `LOG_GROUPS` who may read it [on the page](#the-access-log-on-the-page): nobody without it.
- `MAIL_TRANSPORT=log` writes the codes into the log of the program. Whoever reads it can sign in as
  anybody, so it is for development only.

## When something has leaked

### The session secret

Whoever has it can make a session for any person whose id they know. Set a new `SESSION_SECRET` and
restart idgate at once. All sessions end, the forged ones too, and everybody signs in once more. Tokens are
not affected.

The access log does not show a forged session, because nobody signed in. Look into the logs of the apps.

### An access token

Put the hash of a new token into the row of the agent, or take the row out. The old one is nobody's from
the next request on. Then look in the logs of the apps for what the agent has done.

### A session cookie

Take the person's row out of `people.csv`, and the copy is worth nothing from the next request on. While the
row is out it is not renewed either, so after `SESSION_DAYS` it has ended for good.

When the row comes back before that, with the same id, the copy works again. So for a person who cannot stay
out that long, set a new `SESSION_SECRET`, and everybody signs in once more. Do not give the person another
id: the apps know them by it.

### A password

Give the person a new one with [`set-password`](./configuration.md#the-passwords), or take their row
out of `passwords.csv`. The old one is refused from the next sign-in on. **A new hash ends no
session**: whoever knew the old one may have signed in, and that session is one
[as above](#a-session-cookie). The access log has every sign-in with its client address, and its
`method` says which were by password.

When the file got out, do that for everybody in it.

### Somebody's mailbox

Take the row out until the person has the mailbox back. Whoever was in it may have signed in, and that
session is one [as above](#a-session-cookie). The access log has every sign-in with its client address.

When the person may read [the access log on the page](#the-access-log-on-the-page), whoever was in the
mailbox may have read that too: the addresses of everybody who signed in.

## What idgate does not do

- It has no second factor and no passkeys. [A password](#passwords) is another way in, and not a
  second one.
- It has no page to choose, change or reset a password, and nobody signs up.
- It cannot end one session, and does not know which sessions there are.
- It does not record who asks an app for what, nor when an agent was last seen. The log of each app does.
- Its limits are in the memory of one process, and a restart forgets them.
