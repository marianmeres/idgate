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
| `pnpm run example`                  | idgate and two apps that use it, on one site, see below              |
| `pnpm test` / `pnpm run test:watch` | `node --test` over `tests/**/*.test.ts`                              |
| `pnpm run test:e2e`                 | `build:client`, then the page in a browser: `client/e2e/`            |
| `pnpm run typecheck`                | `tsc --noEmit` over `src`, `tests`, `example` and `scripts`          |
| `pnpm run lint`                     | `biome check .` — format, lint and import order, read-only           |
| `pnpm run check:client`             | `svelte-check` over `client`, and the format of its `.svelte` files  |
| `pnpm run format`                   | fixes format, lint and import order, in `.svelte` files the format   |
| `pnpm run ci`                       | typecheck + lint + test + `check:client` + `test:e2e`: CI's run      |
| `pnpm run build`                    | `tsc -p tsconfig.build.json` → `dist/`, then `build:client`          |
| `pnpm run build:client`             | Vite: `client/` → `dist/client/`                                     |
| `pnpm run smoke:npm`                | packs the package, installs it elsewhere and uses it, see below      |
| `pnpm run smoke:image`              | builds the image, deploys it here and uses it, see below             |
| `sh scripts/build-image.sh [tag]`   | builds `dist/` and the image `idgate:<tag>`, by default `dev`        |
| `pnpm run version:check`            | whether `client/` has the version of the package                     |
| `pnpm run release`                  | `ci`, then bump, commit, tag, push (`@marianmeres/release` via npx)  |
| `pnpm run rp` / `pnpm run rpm`      | patch / minor release: `ci`, bump, tag, build and publish, then push |

To work on the page, run `pnpm run dev` and, in another terminal, `pnpm run dev:client`, and
open <http://localhost:21491>. The page comes from there, and what it asks the server for is
passed on. The code to sign in with is printed where the server runs.

`pnpm run example` builds the page and starts a whole site at <http://127.0.0.1:21492>: idgate
at `/id/`, and the same small app twice. At `/app/` it asks idgate over HTTP, and at `/inside/`
in the same process. The app is `example/app.ts`.

The browser tests need a Chromium. This installs the one they use:

```sh
pnpm --filter idgate-client exec playwright install chromium
```

`pnpm run smoke:npm` is not a part of `ci`, because npm fetches the dependencies from its
registry. Run it before a release. It publishes nothing.

`pnpm run smoke:image` is not a part of it either, because it needs the Docker daemon, and the
network for the base image. It pushes nothing, and removes the containers, the network and the
image that it made.

GitHub runs `pnpm run ci` for every push. For the tag of a release it also builds the image, and
pushes it to `ghcr.io/marianmeres/idgate` under the version.

## License

[MIT](./LICENSE)
