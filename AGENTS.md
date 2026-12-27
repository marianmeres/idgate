# @marianmeres/idgate — Agent Guide

## Quick Reference

- **Stack**: TypeScript (erasable-only), Node LTS (`.node-version`), pnpm, `node:test`, Biome.
  The page: Svelte 5, Vite, Tailwind 4, `@marianmeres/stuic`, Playwright.
- **Install**: `pnpm install` | **Test**: `pnpm test` | **Check all**: `pnpm run ci` |
  **Build**: `pnpm run build`

## Project Structure

```
src/index.ts     the main entry point (package.json "exports"); re-exports the modules
src/kit.ts       the entry point "./kit", for an app that asks idgate; imports nothing
src/demino.ts    the entry point "./demino", middleware for an app on demino; imports types only
src/main.ts      the program: an instance out of the environment; `healthcheck.ts` is its check.
                 No other module reads the environment
src/             library source, run by Node straight from `.ts`
client/          the page, a workspace package of its own that is not published by itself. It
                 is built with the texts of `src/i18n/`, and `client/src/lib/types.ts` takes
                 the server's types; nothing else of the server gets into it
client/e2e/      Playwright specs (`*.spec.ts`) of the built page, over the example site
tests/           `node:test` suites (`*.test.ts`), import from `../src/*.ts`, never from dist
example/         a deployment to try things on: `pnpm run dev`. Its people are made up, and its
                 secret and its one access token are public
example/app.ts   the reference for an app that uses idgate. `site.ts` serves it twice beside
                 idgate, once with the kit over HTTP and once with the one in the same process:
                 `pnpm run example`
dist/            `tsc -p tsconfig.build.json` output, and in `dist/client/` the built page;
                 gitignored; published
docs/            longer-form docs, per domain when they appear; published too, so nothing goes
                 here that is not for whoever installs the package
scripts/         two checks that are not in `ci`. `smoke-npm.ts` packs the package, installs it
                 outside the repository and uses it: `pnpm run smoke:npm`, which needs the npm
                 registry. `smoke-image.sh` does the same for the image, which `build-image.sh`
                 builds: `pnpm run smoke:image`, which needs Docker. `deploy.sh` runs on a host,
                 next to the compose file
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
4. **Tests** — `node:test` + `node:assert/strict`; one `*.test.ts` per module under `tests/`.
   `.env` is loaded if present (`--env-file-if-exists`), see `.env.example`. A server that a
   test starts takes its port from the operating system. Browser specs take `test` and
   `expect` from `client/e2e/helpers.ts`, so that an error in the console fails them. Each
   runs at a desktop size and at 390 px, and calls `expectReadable` and `expectNoSideScroll`
   on every state of a screen. They share one site: `editConfig` changes its configuration
   and puts it back after the test.
5. **Publishing** — `dist` and `docs` (`files`), `exports` with `types` first. What each entry
   exports is pinned by `tests/package.test.ts`. After a change to the entries, `files`, the
   dependencies or the build, run `pnpm run smoke:npm` and `pnpm run smoke:image`. Releasing
   is a human action: `pnpm run rp` / `rpm` (patch / minor), or
   `pnpm run release major --before-push "pnpm run publish:npm"`. `release`
   (`@marianmeres/release` via npx) runs `version:check` and `ci` before it writes anything
   (`--before-bump`), gives `client/package.json` the new version with `version:sync`
   (`--before-commit`), and the publish runs between the tag and the push (`--before-push`): a
   failing gate changes nothing, and a failed publish leaves the commit and tag local, with
   nothing pushed. `ci` runs once per release: the publish step is `publish:npm`, which
   builds and then publishes with `--ignore-scripts`, skipping `prepublishOnly`. That
   script has no gate of its own, so only a release calls it. A bare `pnpm publish` still
   runs `ci` then `build` via `prepublishOnly`.
6. **The page** — a component of `@marianmeres/stuic` before one of your own. No text below
   14 px and no colour but the theme's (`tests/client-rules.test.ts`). Every address is
   relative, because the mount path is not known. Every text comes from `t()`, with its key in
   both catalogs, and there is no `{@html}`. Some of the UI library's props write a string as
   HTML, such as a field's `label` and the error of `EmailVerifyForm`: a text goes there as a
   snippet, or escaped. What the browser keeps is under `idgate:*`. The page sends a person
   only to the `redirect` of `api/boot`, which the server has checked, and by itself not
   twice within 10 seconds (`client/src/lib/return.ts`).

## Before Making Changes

- [ ] Check existing patterns in similar files
- [ ] Add or extend a test in `tests/`, then run `pnpm run ci`
- [ ] Keep this file and `README.md` in step with the code

## Documentation Index

- [README.md](./README.md) — human-facing docs
- [docs/contract.md](./docs/contract.md) — what an app asks idgate, and what it does with the
  answer; keep it in step with `src/kit.ts` and `GET api/whoami`
- `docs/` — per-domain docs as they appear
