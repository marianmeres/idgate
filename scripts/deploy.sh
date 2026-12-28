#!/bin/sh
# Starts the version that `APP_IMAGE_TAG` in `.env` names, in place of the one that runs:
#
#     sh scripts/deploy.sh
#
# It runs on the host, in the directory that `docker-compose.yaml` describes, and needs
# nothing but Docker. It never builds an image. The version is only in `.env`, so that a
# `docker compose up` by hand can never bring another one back.
#
# When neither the version nor a setting has changed, the container that runs is left alone.

set -eu

fail() {
	echo "deploy: $*" >&2
	exit 1
}

if [ "$#" -ne 0 ]; then
	echo "Usage: sh scripts/deploy.sh    (the version is APP_IMAGE_TAG in .env)" >&2
	exit 2
fi

cd "$(dirname "$0")/.."

[ -f .env ] || fail "there is no .env in $(pwd): copy .env.example and fill it in"

# Docker would make a missing one itself, as root: a config/ in which nobody exists, and a
# log/ that idgate could not write into.
[ -d config ] || fail "there is no config/ in $(pwd): create it, with the people in people.csv"
[ -d log ] || fail "there is no log/ in $(pwd): create it, writable for the user of APP_UID in .env"

# names what is not filled in
docker compose config --quiet || fail "docker-compose.yaml and .env do not go together"

# asked of compose, which knows about quotes, comments and the shell's own variables
tag="$(docker compose config --environment | sed -n 's/^APP_IMAGE_TAG=//p')"
case "$tag" in
"" | [.-]* | *[!A-Za-z0-9_.-]*) fail "APP_IMAGE_TAG cannot be an image tag: $tag" ;;
esac

docker compose pull app || fail "version $tag could not be pulled, so nothing has changed"

# --wait: until the container is healthy
if ! docker compose up --detach --wait; then
	docker compose logs --tail 30 app >&2
	fail "version $tag did not become healthy, its last lines are above"
fi

echo "deploy: version $tag runs"
