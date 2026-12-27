# @marianmeres/idgate

Sign-in for a closed group of people and agents, shared by every app of one site.

## Install

```sh
pnpm add @marianmeres/idgate
```

## Development

Node LTS (`.node-version`), pnpm, Biome, `node:test`. The source is erasable-only
TypeScript that Node runs directly; `dist/` is built only for publishing.

| Command                             | Does                                                                 |
| ----------------------------------- | -------------------------------------------------------------------- |
| `pnpm install`                      | installs the dev tooling, and what the page is built with            |
| `pnpm run dev`                      | the server over `example/`, and again after every edit               |
| `pnpm run dev:client`               | the page's dev server, see below                                     |
| `pnpm test` / `pnpm run test:watch` | `node --test` over `tests/**/*.test.ts`                              |
| `pnpm run typecheck`                | `tsc --noEmit` over `src`, `tests` and `example`                     |
| `pnpm run lint`                     | `biome check .` — format, lint and import order, read-only           |
| `pnpm run check:client`             | `svelte-check` over `client`, and the format of its `.svelte` files  |
| `pnpm run format`                   | fixes format, lint and import order, in `.svelte` files the format   |
| `pnpm run ci`                       | typecheck + lint + test + `check:client` + `build:client`: CI's run  |
| `pnpm run build`                    | `tsc -p tsconfig.build.json` → `dist/`, then `build:client`          |
| `pnpm run build:client`             | Vite: `client/` → `dist/client/`                                     |
| `pnpm run release`                  | `ci`, then bump, commit, tag, push (`@marianmeres/release` via npx)  |
| `pnpm run rp` / `pnpm run rpm`      | patch / minor release: `ci`, bump, tag, build and publish, then push |

To work on the page, run `pnpm run dev` and, in another terminal, `pnpm run dev:client`, and
open <http://localhost:21491>. The page comes from there, and what it asks the server for is
passed on. The code to sign in with is printed where the server runs.

## License

[MIT](./LICENSE)
