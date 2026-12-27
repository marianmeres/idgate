#!/bin/sh
# Renders the *.mmd of this directory to a PNG of the same name, with the look of mermaid.json:
#
#     sh docs/diagrams/render.sh                # every diagram
#     sh docs/diagrams/render.sh 03-*.mmd       # some of them
#
# The .mmd files are the sources, and the PNGs are made from them. Edit a .mmd, run this, and
# commit both.
#
# mermaid-cli comes through npx, at the version below, and is no dependency of the package. It
# needs a Chrome, and takes the one that is installed instead of downloading its own: the one
# that PUPPETEER_EXECUTABLE_PATH names, or else the one where macOS has it.

set -eu
cd "$(dirname "$0")"

MERMAID_CLI="@mermaid-js/mermaid-cli@12.2.0"
CHROME="${PUPPETEER_EXECUTABLE_PATH:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"

fail() {
	echo "render: $*" >&2
	exit 1
}

[ -x "$CHROME" ] || fail "there is no Chrome at $CHROME: set PUPPETEER_EXECUTABLE_PATH to one"

if [ "$#" -eq 0 ]; then set -- *.mmd; fi
for source in "$@"; do
	case "$source" in
	*.mmd) [ -f "$source" ] || fail "there is no $source in docs/diagrams" ;;
	*) fail "not a .mmd file: $source" ;;
	esac
done

config="$(mktemp)"
trap 'rm -f "$config"' EXIT
printf '{ "executablePath": "%s" }\n' "$CHROME" >"$config"

for source in "$@"; do
	echo "render: ${source%.mmd}.png"
	# twice the size, to be sharp on a dense screen, and white, to be readable on a dark page
	PUPPETEER_SKIP_DOWNLOAD=1 npx --yes "$MERMAID_CLI" \
		--puppeteerConfigFile "$config" \
		--configFile mermaid.json \
		--input "$source" \
		--output "${source%.mmd}.png" \
		--backgroundColor white \
		--scale 2 \
		--quiet
done
