# Configuration

An instance has a few settings, and a directory with everything that belongs to one deployment: who
exists, the look and the texts.

- [Where the settings come from](#where-the-settings-come-from)
- [Options](#options)
- [The other environment variables](#the-other-environment-variables)
- [The configuration directory](#the-configuration-directory)
- [The people](#the-people)
- [The agents](#the-agents)
- [Access tokens](#access-tokens)
- [The passwords](#the-passwords)
- [Mail](#mail)
- [Colours and fonts](#colours-and-fonts)
- [Texts and languages](#texts-and-languages)
- [The logo and the icon](#the-logo-and-the-icon)
- [The access log](#the-access-log)
- [An identity source of your own](#an-identity-source-of-your-own)

## Where the settings come from

In code, all of them are options of `createIdgate` and `startServer`, which never read the
environment. The program, `dist/main.js`, makes the options out of environment variables, and the
Docker image runs that program.

All settings are read once, at the start, so a change needs a restart. A setting that cannot work
ends the start with a message that names it. The files of
[the configuration directory](#the-configuration-directory) are different: they are read whenever
they are needed.

A variable that is empty counts as not set. The program does not read a `.env` file by itself.
Docker Compose does, and so does Node when it is asked to: `node --env-file=.env …/dist/main.js`.

## Options

| Option                             | Variable                   | Default                             | What it is                                                                                                                                                      |
| ---------------------------------- | -------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publicUrl`                        | `PUBLIC_URL`               | required                            | The address that people open, such as `https://example.com/id`. Its path is where idgate is mounted. `http:` works only on a loopback host                      |
| `sessionSecret`                    | `SESSION_SECRET`           | required                            | Signs the sessions, at least 32 characters: `openssl rand -hex 32`. A new one signs everybody out                                                               |
| `configDir`                        | `CONFIG_DIR`               | required                            | [The configuration directory](#the-configuration-directory)                                                                                                     |
| `mail.transport`                   | `MAIL_TRANSPORT`           | required without `passwords`        | What sends [the mail](#mail) with the code. The variable is `smtp` unless set, and `none` for an instance without mail                                          |
| `mail.from`                        | `SMTP_FROM`                | required with a transport           | The sender of that mail                                                                                                                                         |
| `passwords`                        | `PASSWORDS`                | `false`                             | Whether people sign in with [a password](#the-passwords) as well. The variable is `true` or `false`                                                             |
| `identities`                       |                            | none: the files                     | [An identity source of your own](#an-identity-source-of-your-own), in place of `people.csv`, `agents.csv` and `passwords.csv`                                   |
| `logDir`                           | `LOG_DIR`                  | none                                | The directory of [the access log](#the-access-log). Not `configDir`, and not inside it                                                                          |
| `logGroups`                        | `LOG_GROUPS`               | none                                | The groups whose people may [read the access log on the page](#reading-it-on-the-page): a list in code, separated by commas in the variable. It needs `logDir`  |
| `ipCountryDb`                      | `IP_COUNTRY_DB`            | none                                | The database file that gives [the country of an IP address](#the-country-of-an-ip-address) on that page                                                         |
| `onAccess`                         |                            | none                                | A function that is handed every record of [the access log](#the-access-log)                                                                                     |
| `languages`                        | `LANGUAGES`                | `en,sk`                             | [The languages](#texts-and-languages) offered: a list in code, separated by commas in the variable                                                              |
| `defaultLanguage`                  | `DEFAULT_LANGUAGE`         | the first of `languages`            | For a visitor whose browser asks for none of them                                                                                                               |
| `theme`                            | `THEME`                    | `zinc`                              | [The colours](#colours-and-fonts) of the page, by the name of a theme                                                                                           |
| `mainSiteUrl`                      | `MAIN_SITE_URL`            | none                                | The site this instance is a part of. The page links to it                                                                                                       |
| `supportEmail`                     | `SUPPORT_EMAIL`            | none                                | Whom the page tells people to write to when they cannot sign in                                                                                                 |
| `sessionDays`                      | `SESSION_DAYS`             | `30`                                | How many days a session lasts. One that is used is renewed, at most once a day                                                                                  |
| `cookieName`                       | `COOKIE_NAME`              | made from `publicUrl`               | The name of the session cookie. The default is `idgate_` and eight characters, which no other instance on the host has                                          |
| `cookiePath`                       | `COOKIE_PATH`              | `/`                                 | The path the session cookie is sent to: `/` for every app of the host, or a path that idgate is under. [An app with idgate inside](./embedding.md) sets it      |
| `cookieDomain`                     | `COOKIE_DOMAIN`            | none                                | A parent domain of the public host, to share the session with [apps on its subdomains](./deploy.md#apps-on-other-hosts-of-the-site)                             |
| `allowedOrigins`                   | `ALLOWED_ORIGINS`          | none                                | The origins of [the site's apps on other hosts](./deploy.md#apps-on-other-hosts-of-the-site), such as `https://app.example.com`. A list, or separated by commas |
| `clientIpHeader`                   | `CLIENT_IP_HEADER`         | none                                | The one header in which [the reverse proxy](./deploy.md#the-reverse-proxy) puts the visitor's address. Without it, the address of the connection is used        |
| `otp.codeLength`                   |                            | `6`                                 | How many digits a code has                                                                                                                                      |
| `otp.ttlSeconds`                   | `OTP_TTL_MINUTES`          | `600`                               | How long a code can be used. The variable is in minutes                                                                                                         |
| `otp.maxAttempts`                  | `OTP_MAX_ATTEMPTS`         | `5`                                 | How many wrong guesses use a code up                                                                                                                            |
| `limits.otpRequestPerEmail`        | `LIMIT_OTP_PER_EMAIL`      | `{ max: 5, perSeconds: 3600 }`      | How often a code may be asked for, for one email address. This variable and the next four are a number per hour                                                 |
| `limits.otpRequestPerIp`           | `LIMIT_OTP_PER_IP`         | `{ max: 20, perSeconds: 3600 }`     | How often a code may be asked for from one client address                                                                                                       |
| `limits.otpVerifyPerIp`            | `LIMIT_VERIFY_PER_IP`      | `{ max: 30, perSeconds: 3600 }`     | How often a code may be tried from one client address                                                                                                           |
| `limits.passwordPerEmail`          | `LIMIT_PASSWORD_PER_EMAIL` | `{ max: 5, perSeconds: 3600 }`      | How often a password may be tried for one email address, right or wrong                                                                                         |
| `limits.passwordPerIp`             | `LIMIT_PASSWORD_PER_IP`    | `{ max: 30, perSeconds: 3600 }`     | How often a password may be tried from one client address                                                                                                       |
| `limits.otpRequestCooldownSeconds` |                            | `30`                                | How many seconds pass before a second code may be asked for, for one email address. `0` turns the wait off                                                      |
| `logRetentionMonths`               | `LOG_RETENTION_MONTHS`     | `12`                                | How many months the files of the access log are kept. `0` keeps them all                                                                                        |
| `clientDir`                        |                            | the page in the package             | The directory of another build of the page, as a path or a `file:` URL                                                                                          |
| `logger`                           |                            | a logger that writes to the console | An object with `debug`, `log`, `warn` and `error`. `console` works                                                                                              |
| `now`                              |                            | the clock                           | A function that gives the time in milliseconds. For tests                                                                                                       |

The path of `publicUrl` is made of plain characters, as `/id` and `/docs/id` are. One with `[`, `]`,
`:`, `*` or `;` in it is refused, and so is one with a `%` or with what an address writes with one,
such as a space or a letter with an accent.

What an option of `otp` or `limits` does not say keeps its default, so
`{ otp: { maxAttempts: 3 } }` changes one thing. A name that does not exist there is refused.

When you change `cookiePath` or `cookieDomain` of an instance that is in use, give it another
`cookieName` in the same step. The browsers still have the cookie of before, which idgate would go on
taking and could not remove. With a new name everybody signs in once more.

A limit is a bucket that fills up again: with 5 an hour, five codes may be asked for at once, and
the next one twelve minutes later. An address that is nobody's is counted as well, and so is a
password that was right.

## The other environment variables

These are read by the program and have no option.

| Variable                       | Default              | What it is                                                     |
| ------------------------------ | -------------------- | -------------------------------------------------------------- |
| `HOST`                         | `127.0.0.1`          | The address to listen on. The image sets `0.0.0.0`             |
| `PORT`                         | `21490`              | The port. The image sets `21499`                               |
| `SMTP_HOST`                    | required for `smtp`  | The mail server                                                |
| `SMTP_PORT`                    | `587`                | Its port                                                       |
| `SMTP_SECURE`                  | `true` on port 465   | Whether the connection starts with TLS                         |
| `SMTP_USER`                    | none                 | The user, when the server wants one                            |
| `SMTP_PASS`                    | none                 | The password                                                   |
| `SMTP_REPLY_TO`                | none                 | Where an answer to the mail goes                               |
| `SMTP_EHLO_NAME`               | the name of the host | The name to greet the server with                              |
| `SMTP_SERVERNAME`              | `SMTP_HOST`          | The name to expect in the server's certificate                 |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true`               | `false` accepts any certificate. A last resort, it is not safe |
| `SMTP_CONNECTION_TIMEOUT_MS`   | the mail library's   | How long to wait for a connection                              |
| `SMTP_SOCKET_TIMEOUT_MS`       | the mail library's   | How long to wait for an answer                                 |

A deployment with Docker Compose has eight more, which only the compose file reads:

| Variable               | What it is                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| `APP_IMAGE`            | Where the image comes from, without a tag                                                       |
| `APP_IMAGE_TAG`        | The version to run                                                                              |
| `APP_PORT`             | The port on the host, `21499` by default, on `127.0.0.1` only                                   |
| `APP_UID`              | The [user](./deploy.md#the-user-of-the-container) that the container runs as, `1000` by default |
| `APP_GID`              | The group of that user, `1000` by default                                                       |
| `COMPOSE_PROJECT_NAME` | The name of the compose project                                                                 |
| `IDENTITY_NETWORK`     | The Docker network that [the containers of the apps](./deploy.md#apps-in-containers) join       |
| `IDENTITY_HOST`        | The host name of idgate in that network                                                         |

[`.env.example`](https://github.com/marianmeres/idgate/blob/HEAD/.env.example) has all of them, with
a comment each.

## The configuration directory

```
config/
├── people.csv          the people
├── agents.csv          the agents, when there are any
├── passwords.csv       the passwords, when people sign in with one
├── theme.css           your own colours and fonts, optional
├── lang/<code>.json    your own texts, optional
└── public/             logo.svg, logo-dark.svg, favicon.svg and fonts, optional
```

An edit of any of these takes no restart: the next request sees it. The directory has to exist
when the server starts, and the server never writes into it, so it can be mounted read-only. What
writes there is you: with an editor, a script, or the command [`set-password`](#the-passwords).

Only what is in `public/` can be fetched by a visitor, and by any visitor. Never put anything else
there. The repository has
[a directory to copy from](https://github.com/marianmeres/idgate/tree/HEAD/example/config), with
made-up people.

## The people

`people.csv` has a row for everybody who may sign in. Any spreadsheet can write it:

```csv
id;email;name;groups
m-7k3q9x2a;jana@example.com;Jana Nová;board
m-4t8w2n6c;peter@example.com;Peter Horák;staff
m-9p5h3r7d;eva@example.com;Eva Malá;board staff
m-2v6j8m4f;martin@example.com;Martin Kováč;
```

The first row names the columns, in any order:

| Column   | Also called      | Needed | What it holds                                                                                                                              |
| -------- | ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`     |                  | yes    | 1 to 64 characters of `A-Z a-z 0-9 . _ -`. **It never changes**, and is never given to somebody else                                       |
| `email`  | `e-mail`, `mail` | yes    | The address that the person signs in with, and that the code goes to. It may change                                                        |
| `name`   | `meno`           | no     | For display. Without one, it is the part of the address before the `@`                                                                     |
| `groups` | `skupiny`        | no     | Names between spaces, commas or semicolons. A name is up to 64 characters of `a-z 0-9 _ -`, and what a group may do is decided by each app |

**The id is what the apps store** beside what a person owns or did, so take one that has no reason
to change. A random one is better than a name or an address. Start it with a letter and a dash, such
as `m-` for a member, so that a spreadsheet does not take it for a number. idgate never makes one
up. When somebody has a new address, change the address and keep the id.

- The values are separated by a comma, a semicolon or a tab. The file is UTF-8, or UTF-16 with a
  byte-order mark. In a spreadsheet choose "CSV UTF-8", or letters such as `č` may be lost.
- A value that holds the separator stands in quotes, which a spreadsheet writes by itself. A quote
  that is not closed ends the reading: its row and every row after it are skipped, because where
  that value ends cannot be told.
- A row is skipped when its id or its address is not valid, or when an earlier row has the same
  one. A group name that is not valid is left out, and the row stays.
- What is wrong is one warning in the log of the program, with the file, the rows and the reasons.
  It is not repeated until something about it changes.
- Without the file, or without one of the two columns, nobody can sign in.

Somebody whose row is taken out is nobody on their next request, in every app, even when they are
signed in.

A script that writes the file should write another one beside it and rename that at the end. The
file is read at any moment, and people whose rows are not there yet would be nobody.

## The agents

`agents.csv` has a row for every script and every AI agent. Without the file there are none. It is
read as the people file is:

```csv
id;name;groups;token_hash
a-deploy-bot;Deploy bot;ops;5f0c…9a1e
```

| Column       | Also called          | Needed | What it holds                                                                          |
| ------------ | -------------------- | ------ | -------------------------------------------------------------------------------------- |
| `id`         |                      | yes    | As a person's. People and agents share one set of ids                                  |
| `token_hash` | `token-hash`, `hash` | yes    | The hash of the agent's [access token](#access-tokens): 64 characters. Never the token |
| `name`       |                      | no     | For display. Without one, it is the id                                                 |
| `groups`     |                      | no     | As a person's                                                                          |

A row is skipped when its id or its hash is not valid, when an earlier row has the same one, or
when its id is a person's. The hash in the example above is cut short, so it would be skipped too.
A warning never repeats what a cell holds, because it could be a token that somebody put there by
mistake.

The two files are apart so that the people can be generated, from a list of members for example,
by a script that knows nothing of the agents.

## Access tokens

**Make one.** The command prints a new token and its hash. It takes no argument and stores nothing:

```sh
# with Node
npx @marianmeres/idgate new-token

# with Docker Compose, in the directory of the deployment
docker compose exec app node dist/cli/new-token.js
```

```
token: idg_…
token_hash: 5f0c…9a1e
```

**Give it out once.** The token goes to the agent, over a way that is safe for a password, and is
not kept anywhere else. The hash goes into a row of `agents.csv`. Nobody can get the token back from
the hash. If it is lost, make a new one.

The agent sends it with every request to an app: `Authorization: Bearer <token>`.

**Take it back.** Take the row out of `agents.csv`, and the token is nobody's on the next request.
To replace a token, put the new hash into the same row. The agent keeps its id, and with it what it
owns in the apps.

In code, `newToken()` and `hashToken(token)` do the same. A token that idgate did not make works as
well, when it is up to 512 visible ASCII characters without a space. Make sure that nobody can guess
it: there is no limit on wrong tokens. [What a token is worth](./security.md#access-tokens) is in the
security notes.

## The passwords

Unless you turn them on, nobody has a password: a person signs in with a code that is sent to their
address. With `passwords` on, a person can sign in with the address and a password as well. That is
for a deployment of a handful of people, where a mail server would be more work than the sign-in
is worth. Where there is mail, the code is the better way: nobody has to keep a secret, and nobody
can choose a weak one.

`passwords.csv` has a row for each person who has a password. It is read as the people file is:

```csv
id;password_hash
m-7k3q9x2a;scrypt:ln=15:r=8:p=3:…
```

| Column          | Also called             | Needed | What it holds                                                               |
| --------------- | ----------------------- | ------ | --------------------------------------------------------------------------- |
| `id`            |                         | yes    | The id of a person in `people.csv`                                          |
| `password_hash` | `password-hash`, `hash` | yes    | The hash of the password, as the commands below make it. Never the password |

A row is skipped when its id or its hash is not valid, when an earlier row has the same id, or when
its id is not a person's. The hash in the example above is cut short, so it would be skipped too. A
warning never repeats what a cell holds, because it could be a password that somebody put there by
mistake. A person without a row cannot sign in with a password, and without the file nobody can.

The file is apart from `people.csv`, so that the list of people can stay the export of a
spreadsheet that is passed around, while the hashes stay with the operator.

**Give somebody one.** The command finds the person in `people.csv`, by the address or by the id,
puts the hash of a new password into their row of `passwords.csv`, and prints the password:

```sh
npx @marianmeres/idgate set-password jana@example.com --config ./config
```

```
password: k7mq-x2vd-…
```

The password is four groups of four letters and digits, and is printed this once. It goes to the
person, over a way that is safe for one, and is not kept anywhere else. A person who had a password
has the new one from the next sign-in on.

- Every other row stays as it is, and so do the separator and the names of the columns. The file is
  replaced as a whole, so idgate never reads a part of it.
- When the person is not in `people.csv`, the command says so and writes nothing. It does the same
  when a row of either file cannot be read: an id, an address or a hash is not valid, an earlier row
  has the same one, or a quote is not closed. A hash that is left of somebody who is not in
  `people.csv` any more is no reason to refuse, and stays.
- It makes the file when there is none. **Only its owner can read a new one** (mode `600`), and the
  user that idgate runs as has to be able to: in the image, that is uid 1000. A file that was there
  keeps its owner and its mode.

In a project that has the package, `npx` runs the version that is installed. Elsewhere it fetches
the package from npm. Type the whole name: a package that is called `idgate` alone is not this one.

**Print one, and write the row yourself.** `new-password` prints a password and its hash, and stores
nothing. That is the way in the image, where the configuration is mounted read-only. The hash goes
into a row of `passwords.csv`, with the person's id:

```sh
# with Docker Compose, in the directory of the deployment
docker compose exec app node dist/cli/new-password.js

# with Node
npx @marianmeres/idgate new-password
```

```
password: k7mq-x2vd-…
password_hash: scrypt:ln=15:r=8:p=3:…
```

**One that somebody chose.** With `--stdin` neither command makes a password. It reads one line from
its input, of at least 12 characters, and does not print it. So a person can run `new-password` and
hand over the hash alone:

```sh
npx @marianmeres/idgate new-password --stdin
```

At a keyboard the password shows while it is typed. It is never an argument of a command, where the
shell would keep it.

**Take it back.** Take the row out. That counts at the next sign-in. There is no page for any of
this: nobody sets or resets a password but the operator. A session that has begun
[goes on](./security.md#a-password).

**Without mail.** `PASSWORDS=true` with `MAIL_TRANSPORT=none` is an instance that sends no mail. Its
page asks for the address and the password, and none of the `SMTP_…` variables is needed. In code,
that is `passwords: true` and no `mail`. With neither of the two nobody could sign in, so the start
is refused.

With both, the page starts with the code and has a link to the password. What the page offers
never depends on the address that was typed, or it would tell who has a password.

In code, `newPassword()` and `hashPassword(password)` do what `new-password` does.
[What a password is worth](./security.md#passwords) is in the security notes.

## Mail

idgate sends one mail, the one with the code. `MAIL_TRANSPORT` says how:

| Value  | What happens                                                                                |
| ------ | ------------------------------------------------------------------------------------------- |
| `smtp` | It goes out through the server that the `SMTP_…` variables name. This is the default        |
| `log`  | It is printed in the log of the program, code included. For development only                |
| `mock` | It is kept in memory and nobody sees it. For tests                                          |
| `none` | There is no mail, and nobody signs in with a code. It needs [the passwords](#the-passwords) |

With `smtp` the program tries the mail server when it starts, and says in its log whether that
worked. It goes on either way, because a mail server may be away only for a while. A mail that could
not be sent is in the log. The person is not told, because the page says the same to everybody.

In code, `mail.transport` is an object with a method `send`, as
[`@marianmeres/send-email`](https://www.npmjs.com/package/@marianmeres/send-email) makes them. An
instance without `mail` sends none:

```js
import { createIdgate } from "@marianmeres/idgate";
import { createNodemailerTransport } from "@marianmeres/send-email";

const transport = createNodemailerTransport({
	host: "smtp.example.com",
	auth: { user: "idgate", pass: process.env.SMTP_PASS },
});

const idgate = createIdgate({
	publicUrl: "https://example.com/id",
	sessionSecret: process.env.SESSION_SECRET,
	configDir: "./config",
	mail: { transport, from: "idgate@example.com" },
});
```

## Colours and fonts

Every colour of the page comes from a theme, and `theme` chooses one by its name. The themes are
those of the package `@marianmeres/design-tokens`. This release comes with:

`amber-olive-safari`, `blue-orange`, `coral-amber`, `cyan-amber`, `cyan-fuchsia`, `cyan-ink`,
`cyan-red`, `cyan-slate`, `cyan-violet`, `disco`, `electric-lemonade`, `emerald-amber-forest`,
`emerald-pink`, `fuchsia-emerald`, `gray`, `hummingbird`, `indigo-amber`, `lime-fuchsia-neon`,
`mauve`, `mauve-lime-electric`, `mauve-teal`, `mint-graphite`, `mist`, `mist-indigo-fjord`,
`mist-violet-aurora`, `monokai-cyan`, `monokai-green`, `monokai-pink`, `nebula`, `night-candy`,
`old-glory`, `olive`, `olive-amber-safari`, `orange-pink-sunset`, `peacock`, `pink-emerald`,
`pink-teal`, `purple-yellow`, `rainbow`, `red-blue`, `red-cyan`, `red-sky`, `red-sky-slate`,
`rose-teal`, `sky-amber`, `slate-cyan`, `slate-teal-ocean`, `stone`, `stone-orange-earth`,
`stone-teal-oasis`, `taupe`, `taupe-olive-clay`, `taupe-rose-blush`, `teal-rose`, `velvet`,
`violet-lime`, `violet-rose-dusk`, `watermelon`, `zinc`.

An installation may have a newer version of that package, with more of them. Its own list is the
names of the files in `node_modules/@marianmeres/design-tokens/dist/css/`.

**Your own CSS** goes into `theme.css`, up to 100,000 bytes. It comes after the theme, so what it
sets wins. Set the theme's variables, once for light and once for dark:

```css
:root {
	--stuic-color-primary: #1d4ed8;
	--stuic-color-primary-foreground: #ffffff;
}
:root.dark {
	--stuic-color-primary: #93c5fd;
	--stuic-color-primary-foreground: #000000;
}
```

The names of the variables are in the stylesheet that an instance serves, at `theme.css` under its
address.

**A font** is a file in `public/` and the variable `--font-sans` in `theme.css`. An address there starts
from the page:

```css
@font-face {
	font-family: "Club Sans";
	src: url("./public/club-sans.woff2") format("woff2");
}
:root {
	--font-sans: "Club Sans", system-ui, sans-serif;
}
```

Set the variable, and not the `font-family` of `body`: the buttons and the fields read the variable, and
would keep the font of the system. The headings have the same font. For another one, add a rule for
`h1, h2`.

The page loads nothing from another host, fonts included.

**Light and dark** are not a setting. Every theme has both, and a visitor chooses on the page. Until
then the page does as the device does.

## Texts and languages

The page and the mail come in English (`en`) and Slovak (`sk`). `languages` chooses which are
offered. A visitor gets the one that the browser asks for, and may change it.

`lang/<code>.json` changes texts of a language. The first one to set is `app.title`, what your
deployment is called. The page has it as its title and the mail names it:

```json
{
	"app.title": "Example club",
	"login.description": "For the members of the club.\nNot a member yet? Write to us.",
	"common.main_site": "Back to the club"
}
```

- `login.description` is shown on the sign-in screen, and is empty unless you set it.
- All the texts with their names are in
  [`src/i18n/en.ts`](https://github.com/marianmeres/idgate/blob/HEAD/src/i18n/en.ts). A text that you
  do not set keeps its own.
- A part in braces, such as `{count}`, is filled in.
- A text with a number has one name for each plural form of the language: `_one` and `_other` in
  English, `_one`, `_few`, `_many` and `_other` in Slovak.
- A text is shown as it is. HTML in it is not markup.
- A name that idgate does not know is ignored, so an app that runs idgate inside itself may keep its
  own texts in the same files.
- A file that is not valid JSON, or is larger than 256 KiB, is ignored with a warning.

**Another language** is its code in `languages` and a file with its texts: `en,sk,de` and
`lang/de.json`. What the file does not have is in English.

## The logo and the icon

| File                   | What it is                                                           |
| ---------------------- | -------------------------------------------------------------------- |
| `public/logo.svg`      | In place of the title at the top of the page, 64 pixels high         |
| `public/logo-dark.svg` | The same for the dark scheme. Without it, `logo.svg` is used in both |
| `public/favicon.svg`   | The icon in the browser's tab                                        |

Without a logo the page shows `app.title`.

## The access log

idgate can record who signed in. There is one record for each of these:

| Event           | When                                                | What it holds besides `time`, `event`, `email` and `ip` |
| --------------- | --------------------------------------------------- | ------------------------------------------------------- |
| `otp_requested` | A code was asked for                                | `known`: whether the address is a person's              |
| `login_ok`      | A code or a password was right, and a session began | `id`, and `method`: `code` or `password`                |
| `login_failed`  | A code or a password was not right                  | `method` and `reason`                                   |
| `logout`        | Somebody who was signed in signed out               | `id`                                                    |

For a code, the `reason` is `mismatch` for a wrong one, `no_code` when this browser has asked for none
for this address, `expired`, `exhausted` when its attempts were used up, or `unknown` when the code was
right and the address is nobody's, such as that of a person who was taken out in the meantime.

For a password, it is `mismatch` for a wrong one, `no_password` when the person has none, or
`unknown` when the address is nobody's. The page tells none of the three apart. The log does, and
it never holds a password.

**`logDir`** gets a file for each month, `access-YYYY-MM.jsonl`, with a JSON object on each line:

```json
{
	"time": "2026-12-18T12:00:00.000Z",
	"event": "login_ok",
	"email": "jana@example.com",
	"ip": "198.51.100.10",
	"id": "m-7k3q9x2a",
	"method": "code"
}
```

A file is removed when it is older than `logRetentionMonths`. The months are in UTC.

**`onAccess`** is a function of yours that is handed each record as an object:

```js
const options = {
	onAccess: async (record) => {
		await myLog.append(record);
	},
};
```

Either may be set, or both, or none. **There is no sign-in without its record**: when a place that is
set cannot take it, the answer is a `500` and no session begins. So a function that throws, or never
ends, keeps people out. With `logDir`, the program checks at the start that it can write there.

A request with a token leaves no record, and neither does an app that asks who is calling. The log
holds the addresses of people, so think of it when somebody asks to be forgotten.

### Reading it on the page

With `logGroups`, the people of these groups can read the log in a browser, at `log` under the
address of the instance:

```sh
LOG_DIR=/srv/idgate/log
LOG_GROUPS=board
```

For `https://example.com/id` that is `https://example.com/id/log`, the newest record first: a table on a
wide screen, and a block for each record on a phone. With an address stands the name that the person has
**today**, when there still is one. A field finds an address, an id or an IP address.

**One tap shows what needs a look**: the sign-ins that failed, and the codes that were asked for with
an address that is nobody's. The page never tells a visitor that an address is not known. So a person
whose address has a typing mistake in `people.csv` is told to check their mail, and waits. Here you
see it, and can correct the file before they give up.

- It shows the files, so it needs `logDir`, and without one the server does not start. An instance
  that has `onAccess` alone has no such screen.
- Whoever may read it finds a link to it once they are signed in. An app can have one as well: the
  answer about such a person has the address, as [`logUrl`](./contract.md#the-question-and-the-answer).
- Nobody else gets the link or a record. An agent does not either, whatever groups it is in.
- The groups of a person are looked up each time, so a change in `people.csv` counts at once.
- There is no live view. A reload shows what is new.
- The files are only read, and a line that is not a record is passed over.

Read [what this opens](./security.md#the-access-log-on-the-page) before you turn it on.

### The country of an IP address

With `ipCountryDb` as well, the country stands after each IP address on that page, in the language of
the page. So a member at home is told from somebody on another continent at a glance:

```sh
IP_COUNTRY_DB=/srv/ipinfo/ipinfo_lite.mmdb
```

It is the path of an [IPinfo Lite](https://ipinfo.io/lite) database, which is free, in the MMDB format.
idgate does not come with one and does not download one:
[the deployment](./deploy.md#the-countries-in-the-access-log) does that.

- **It is a good guess, and no more.** A VPN, a phone abroad and the network of a company all give
  another country. So the page does not mark a foreign one, and nobody is refused for theirs.
- It is looked up when the log is read, by the database of **today**, as the name is. So the records from
  before the setting have a country too, and the one beside an old record may change. The files and
  `onAccess` do not have it.
- A private address has none, and neither has one that the database does not know.
- The database is loaded when somebody first opens the log, and then takes some 24 MB of memory. A new file
  in its place is in use within seconds, without a restart.
- While the file is missing or cannot be used, the log is shown without countries, and the program logs why,
  once. The next time that somebody opens it, the file is tried again. Signing in never depends on it.
- Without `logGroups` the setting does nothing.

Below the records the page says that the data is from IPinfo, with a link. The licence of the data asks for
that, so keep it when you build a page of your own.

## An identity source of your own

`identities` takes the place of the files, for people who are in a database already. A source has two
functions, and two more that it may have:

```js
import { createIdgate, normalizeEmail } from "@marianmeres/idgate";

/** @type {import("@marianmeres/idgate").IdentitySource} */
const identities = {
	// `email` is trimmed and in lower case
	async byEmail(email) {
		return toPerson(await members.findByEmail(email));
	},
	async byId(id) {
		return toPerson(await members.findById(id));
	},
	// Optional. `hash` is the SHA-256 of the token, in lower-case hexadecimal
	async byTokenHash(hash) {
		const bot = await bots.findByTokenHash(hash);
		if (!bot) return null;
		const { id, name } = bot;
		return { id, kind: "agent", email: null, name, groups: ["bots"] };
	},
	// Needed where `passwords` is on. The hash is one that `hashPassword` made
	async passwordHashByEmail(email) {
		const member = await members.findByEmail(email);
		return member?.passwordHash ?? null;
	},
};

function toPerson(member) {
	if (!member) return null;
	const { id, email, name, groups } = member;
	return { id, kind: "person", email: normalizeEmail(email), name, groups };
}

const idgate = createIdgate({ ...settings, identities });
```

- It is asked on every request, and idgate keeps no answer. So somebody who is taken out is nobody
  at once, and a slow source makes every app slow.
- `null` is nobody. When a function **throws**, the source cannot answer: idgate answers `503`, and
  nobody is signed in or out by it. Never return `null` because a database is away.
- An identity has all five fields, and `groups` is a list, empty for none.
- An answer of the wrong kind is nobody. `byEmail` and `byId` have to give a person, with exactly
  the address or the id that was asked for, and `byTokenHash` an agent, whose `email` is `null`.
- A source is never given a token, only its hash. Without `byTokenHash` there are no agents.
- A source is never given a password either. With [`passwords`](#the-passwords) on,
  `passwordHashByEmail` gives the hash of the person with that address, and idgate does the
  comparing. `null` is for an address that is nobody's and for a person without a password. Do the
  same work for both, or the time it takes tells them apart. An instance with `passwords` on
  refuses a source without this function.

`createFileIdentities({ configDir })` is the source over the files, for one that adds something to
it: the people from the file, and the agents from a table.

```js
import { createFileIdentities } from "@marianmeres/idgate";

const files = createFileIdentities({ configDir: "./config" });
const identities = { byEmail: files.byEmail, byId: files.byId, byTokenHash };
```
