#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# fluxmpp: builds the app for the worker next to this file, as the cloudflare build of
# fluxmpp.tijn.dev runs it. the build image has node and pnpm but no rust, so that is
# installed here when it is missing
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"

if ! command -v cargo >/dev/null; then
	curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal \
		--default-toolchain 1.100.1 --target wasm32-unknown-unknown
	export PATH="$HOME/.cargo/bin:$PATH"
fi

pnpm install --filter "fluxer_app..." --frozen-lockfile
bash fluxer_app/fluxmpp/setup.sh

cd fluxer_app
# a failing test stops the build, so it is not deployed
node --test 'src/**/*.test.mjs'
export NODE_ENV=production
export BUILD_VERSION="${WORKERS_CI_COMMIT_SHA:-$(git rev-parse HEAD)}"
./node_modules/.bin/rspack build --mode production
pnpm tsx scripts/build-sw.mjs
# the source maps are most of the upload and only devtools reads them
find dist -name '*.map' -delete
# workers assets cap a file at 25 MiB and the onnxruntime wasm for voice
# camera effects is over it, voice is off in the in page instance
find dist/assets -name '*.wasm' -size +25M -print -delete
