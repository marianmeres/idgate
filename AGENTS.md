# @marianmeres/idgate — Agent Guide

## Quick Reference

- **Stack**: TypeScript (erasable-only), Node LTS (`.node-version`), pnpm, `node:test`, Biome.
  The page: Svelte 5, Vite, Tailwind 4, `@marianmeres/stuic`, Playwright.
- **Install**: `pnpm install` | **Test**: `pnpm test` | **Check all**: `pnpm run ci` |
  **Build**: `pnpm run build`
- **What it is for**: [README.md](./README.md). This file is for whoever works on it.

## Commands

The source is TypeScript that Node runs directly; `dist/` is built only for publishing.

| Command                             | Does                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `pnpm install`                      | installs the dev tooling, and what the page is built with              |
| `pnpm run dev`                      | the server over `example/`, and again after every edit                 |
| `pnpm run dev:client`               | the page's dev server, see below                                       |
| `pnpm run example`                  | builds the page, then idgate and two apps that use it, on one site     |
| `pnpm run new-token`                | prints a new access token and its hash                                 |
| `pnpm run new-password`             | prints a new password and its hash; with `--stdin`, hashes a typed one |
| `node src/cli/idgate.ts <command>`  | the command of the package: the two above, and `set-password`          |
| `pnpm test` / `pnpm run test:watch` | `node --test` over `tests/**/*.test.ts`                                |
| `pnpm run test:e2e`                 | `build:client`, then the page in a browser: `client/e2e/`              |
| `pnpm run typecheck`                | `tsc --noEmit` over `src`, `tests`, `example` and `scripts`            |
| `pnpm run lint`                     | `biome check .` — format, lint and import order, read-only             |
| `pnpm run check:client`             | `svelte-check` over `client`, and the format of its `.svelte` files    |
| `pnpm run format`                   | fixes format, lint and import order, in `.svelte` files the format     |
| `pnpm run ci`                       | typecheck + lint + test + `check:client` + `test:e2e`: CI's run        |
| `pnpm run build`                    | `tsc -p tsconfig.build.json` → `dist/`, then `build:client`            |
| `pnpm run build:client`             | Vite: `client/` → `dist/client/`                                       |
| `pnpm run smoke:npm`                | packs the package, installs it elsewhere and uses it. Needs npm        |
| `pnpm run smoke:image`              | builds the image, deploys it here and uses it. Needs Docker            |
| `sh scripts/build-image.sh [tag]`   | builds `dist/` and the image `idgate:<tag>`, by default `dev`          |
| `pnpm run version:check`            | whether `client/` has the version of the package                       |
| `pnpm run release`                  | `ci`, then bump, commit, tag, push (`@marianmeres/release` via npx)    |
| `pnpm run rp` / `pnpm run rpm`      | patch / minor release: `ci`, bump, tag, build and publish, then push   |

To work on the page, run `pnpm run dev` and, in another terminal, `pnpm run dev:client`, and open
<http://localhost:21491>. The page comes from there, and what it asks the server for is passed on.
The code to sign in with is printed where the server runs. The example has passwords on too:
the one of `jana@example.com` is in `example/password.ts`.

`pnpm run example` is at <http://127.0.0.1:21492>: idgate at `/id/`, and the same small app twice.
At `/app/` it asks idgate over HTTP, and at `/inside/` in the same process.

The browser tests need a Chromium. This installs the one they use:

```sh
pnpm --filter idgate-client exec playwright install chromium
```

## Project Structure

```
src/index.ts     the main entry point (package.json "exports"); re-exports the modules
src/kit.ts       the entry point "./kit", for an app that asks idgate; imports nothing
src/demino.ts    the entry point "./demino", middleware for an app on demino; imports types only
src/app.ts       the factory `createIdgate`: every route, and the kit of the same process
src/main.ts      the program: an instance out of the environment; `healthcheck.ts` is its check.
                 No other module reads the environment
src/options.ts, src/env.ts
                 every option with its check and its default; the variables that set them
src/cli/         commands a person runs. `idgate.ts` is the package's `bin`, and runs the others:
                 `npx @marianmeres/idgate <command>`
src/access-log.ts, src/access-log-reader.ts
                 the access log: its files, written a line at a time; and read back a page at a
                 time, for the people of `logGroups`
src/ip-countries.ts
                 the countries beside the IP addresses there, out of the database file of
                 `ipCountryDb`: loaded when the log is first read, and never needed
src/passwords-edit.ts
                 writes `passwords.csv`, for `set-password`. No module of the server imports it
src/i18n/        the texts of the page and of the mail, in two catalogs with the same keys
src/             library source, run by Node straight from `.ts`
client/          the page, a workspace package of its own that is not published by itself. It
                 is built with the texts of `src/i18n/`, and `client/src/lib/types.ts` takes
                 the server's types; nothing else of the server gets into it
client/e2e/      Playwright specs (`*.spec.ts`) of the built page, over the example site
tests/           `node:test` suites (`*.test.ts`), import from `../src/*.ts`, never from dist.
                 `fixtures/ip-country/` has a small IP database of IPinfo's, with its licence
example/         a deployment to try things on: `pnpm run dev`. Its people are made up, and its
                 secret and its one access token are public
example/app.ts   the reference for an app that uses idgate. `site.ts` serves it twice beside
                 idgate, once with the kit over HTTP and once with the one in the same process:
                 `pnpm run example`. The README shows a part of it, word for word
dist/            `tsc -p tsconfig.build.json` output, and in `dist/client/` the built page;
                 gitignored; published
docs/            the documents for those who use it; published too, so nothing goes here that is
                 not for whoever installs the package. `tests/docs.test.ts` holds them, the
                 README and this file to the code
docs/diagrams/   pictures of the design and its flows, which the package leaves out: Mermaid
                 sources, the PNGs made from them by `render.sh`, and a README about each
scripts/         two checks that are not in `ci`. `smoke-npm.ts` packs the package, installs it
                 outside the repository and uses it: `pnpm run smoke:npm`, which needs the npm
                 registry. `smoke-image.sh` does the same for the image, which `build-image.sh`
                 builds: `pnpm run smoke:image`, which needs Docker. Neither publishes or pushes
                 anything, and both remove what they made. `deploy.sh` runs on a host, next to
                 the compose file
Dockerfile, docker-compose.yaml, .env.example
                 the image, made from a `dist/` that is built before, and one deployment of it.
                 A new environment variable goes into `.env.example` too:
                 `tests/deployment.test.ts`
.github/workflows/
                 `ci.yml` runs `pnpm run ci` for every push. `build-image.yml` builds and pushes
                 the image when the tag of a release arrives. Neither publishes to npm. What they
                 do is pinned by `tests/workflows.test.ts`
tmp/             scratch, gitignored
```

## Critical Conventions

1. **Runtime policy** — Node at the keyboard and in production, npm as the registry. No
   `Deno.*`, `Bun.*`, `bun:*`, `jsr:` or `npm:` specifiers. Web standards first; `node:*`
   where they don't reach. Nothing is built, tested or documented for Bun or Deno.
2. **Erasable TypeScript** — no `enum`, `namespace`, constructor parameter properties;
   `import type` for types; explicit `.ts` import extensions (rewritten to `.js` on emit).
   Node strips types and never checks them: `pnpm run typecheck` is the only type gate.
3. **Formatting** — tabs, 4 wide, 90 columns, double quotes (`biome.json`); JSON is tabs too,
   except manifests (`package.json`) at 2 spaces; YAML 2 spaces. `pnpm run format` before
   committing; `pnpm run lint` is the read-only check CI runs. Markdown is formatted too
   (tables aligned, front matter as YAML); Markdown that is data (prompts, LLM context,
   fixtures, golden files) must first be excluded in `files.includes` (`"!prompts"`).
   Biome leaves `.svelte` files alone: Prettier formats them, in the same style.
4. **Public repository** — no committed file, and no commit message, names a private package
   or project, a path of somebody's machine, or an id of a working plan. An app that uses
   idgate is "an app". People and agents are made up, at `example.com`. The one token in the
   repository is the example's, and its text says that it is public. A dependency that brings
   a new name of the scope goes into the list of `tests/public-clean.test.ts`, once it is
   public on npm.
5. **Words** — an **identity** is anybody or anything idgate knows. A **person** is one of the
   kind `person`, an **agent** one of the kind `agent`. Types, options, answers and error
   codes say `identity`; the other two only where one kind is meant.
6. **The environment** — read only by `src/main.ts` and `src/healthcheck.ts`. Everything else
   takes options, and logs through the logger from them: no `console.*` in `src/`. No token,
   no password and no cell of `agents.csv` or `passwords.csv` is ever logged. A command does
   not repeat an argument that it refuses: it may be one of them.
7. **Tests** — `node:test` + `node:assert/strict`; one `*.test.ts` per module under `tests/`.
   `.env` is loaded if present (`--env-file-if-exists`), see `.env.example`. No test reaches
   the network. A server that a test starts takes its port from the operating system.
8. **Browser tests** — a spec takes `test` and `expect` from `client/e2e/helpers.ts`, so that
   an error in the console fails it. Each runs at a desktop size and at 390 px, and calls
   `expectReadable` and `expectNoSideScroll` on every state of a screen. They share one site:
   `editConfig` changes its configuration and puts it back after the test.
9. **The page** — a component of `@marianmeres/stuic` before one of your own. No text below
   14 px and no colour but the theme's (`tests/client-rules.test.ts`). Every address is
   relative, because the mount path is not known. Every text comes from `t()`, with its key in
   both catalogs, and there is no `{@html}`. Some of the UI library's props write a string as
   HTML, such as a field's `label` and the error of `EmailVerifyForm`: a text goes there as a
   snippet, or escaped. What the browser keeps is under `idgate:*`. The page sends a person
   only to the `redirect` of `api/boot`, which the server has checked, and by itself not
   twice within 10 seconds (`client/src/lib/return.ts`). From `./log`, its second address, it
   sends nobody.
10. **The contract** — `src/kit.ts`, `GET api/whoami` and `docs/contract.md` say the same, and
    apps of other versions rely on it. A change that an older kit cannot read needs a new
    `CONTRACT_VERSION`. Asked over HTTP or in the same process, the answer is the same.
11. **The ways to sign in** — a code by mail (`mail`) and a password (`passwords`) are each one
    function in `src/app.ts`, with routes of its own that exist only in an instance that has
    that way. What the page offers is `signInWith` of `api/boot`, decided for the deployment
    and never for an address. Each way does the same work, in the same order, for an address
    that is known and one that is not. A password is set by the operator only: no route changes
    or resets one, and the server never writes into the configuration directory. The command
    `set-password` does, and writes nothing while a row of either file cannot be read.
12. **Publishing** — `dist` and `docs` (`files`), `exports` with `types` first, and one `bin`.
    What each entry exports is pinned by `tests/package.test.ts`. The documents write the
    command as `npx @marianmeres/idgate`, because the bare name on npm is not ours. The files
    `dist/cli/new-token.js` and `dist/cli/new-password.js` keep their paths: they are run by
    them in the image, and the documents of apps name them. After a change to the entries, the
    `bin`, `files`, the dependencies or the build, run `pnpm run smoke:npm` and
    `pnpm run smoke:image`. Releasing is a human action: `pnpm run rp` / `rpm` (patch /
    minor), or `pnpm run release major --before-push "pnpm run publish:npm"`. `release`
    (`@marianmeres/release` via npx) runs `version:check` and `ci` before it writes anything
    (`--before-bump`), gives `client/package.json` the new version with `version:sync`
    (`--before-commit`), and the publish runs between the tag and the push (`--before-push`): a
    failing gate changes nothing, and a failed publish leaves the commit and tag local, with
    nothing pushed. `ci` runs once per release: the publish step is `publish:npm`, which
    builds and then publishes with `--ignore-scripts`, skipping `prepublishOnly`. That
    script has no gate of its own, so only a release calls it. A bare `pnpm publish` still
    runs `ci` then `build` via `prepublishOnly`.
13. **The access log on the page** — off without `logGroups`: no route, no screen, no field. Only
    the session of a person opens it, never a token, and there is no CORS on `GET api/log`: the
    apps get a link (`logUrl`), and never the records. `logUrl` is in an answer only when the
    person in it may read the log. The address of a failed sign-in is what a stranger typed. The
    files may be long, and a line may be anything, so the reader has a limit for both.
    A name and a country are looked up when the log is read, and are never written. The country
    comes from a file on the host: no address of a person is sent anywhere. Without a database
    that can be used, both the log and signing in work as they do without the setting. The credit
    to IPinfo below the records is a condition of the licence of the data.

## Before Making Changes

- [ ] Check existing patterns in similar files
- [ ] Add or extend a test in `tests/`, then run `pnpm run ci`
- [ ] Keep this file, `README.md` and `docs/` in step with the code. `tests/docs.test.ts` fails
      when an option, a variable, a route, an export or a theme is missing there
- [ ] When a flow or a default changes that a diagram shows, change its `.mmd` in
      `docs/diagrams/`, run `sh docs/diagrams/render.sh`, look at the PNG, and commit both. No
      test sees that a diagram is out of date

## Documentation Index

- [README.md](./README.md) — what idgate is, and the quick starts
- [docs/configuration.md](./docs/configuration.md) — every option and variable, the people, the
  agents and their tokens, the passwords, the look, the texts, the access log, an identity source
- [docs/contract.md](./docs/contract.md) — what an app asks idgate, and what it does with the
  answer; keep it in step with `src/kit.ts` and `GET api/whoami`
- [docs/api.md](./docs/api.md) — every export of the three entries, and every HTTP route
- [docs/embedding.md](./docs/embedding.md) — an app that runs idgate inside itself
- [docs/deploy.md](./docs/deploy.md) — the image, the reverse proxy, the network, upgrades
- [docs/security.md](./docs/security.md) — the rules that must not regress, and their limits
- [docs/diagrams/README.md](./docs/diagrams/README.md) — seven diagrams: the site, the two ways to
  run, the first visit, a request to an app, who is calling, and the two ways to sign in
