# The idgate image, assembled from a `dist/` that is built before: the tools that build the page
# never enter it. `sh scripts/build-image.sh` makes both.
#
# Nothing in it belongs to one deployment. The settings come from the environment, and the
# people, the agents, the look and the texts from `/config`. See `docker-compose.yaml`.

FROM node:26-slim AS dependencies
WORKDIR /app

# The page's manifest is here because the lockfile names it. It has development dependencies
# only, so nothing is installed for it.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY client/package.json client/

# the pnpm that `packageManager` names; Node 26 comes without corepack
RUN npm install --global --no-audit --no-fund \
	"$(node -p "require('./package.json').packageManager")"
RUN pnpm install --prod --frozen-lockfile

FROM node:26-slim
WORKDIR /app

ENV HOST=0.0.0.0 \
	PORT=21499 \
	CONFIG_DIR=/config \
	LOG_DIR=/log

COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY dist/ ./dist/

# A new volume takes the owner from here. A mounted directory keeps its own, so on the host it
# has to be writable for uid 1000, which is `node`, or for the user that the container is run
# as in its place: nothing else in the image needs this one.
#
# There is no `/config`, on purpose: a container that was given none does not start, and says
# so. With an empty one it would start and know nobody.
RUN mkdir /log && chown node:node /log
VOLUME /log

EXPOSE 21499
USER node

# The program gives up after 5 seconds and says why, so Docker waits a little longer.
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --start-interval=1s \
	CMD ["node", "dist/healthcheck.js"]

# not through a shell, so that the SIGTERM of `docker stop` reaches the program
CMD ["node", "dist/main.js"]
