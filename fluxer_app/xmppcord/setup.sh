#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# xmppcord: gets fluxer_app ready to run without the rust ci tool. it builds the markdown parser to
# wasm, which needs only cargo and the wasm32-unknown-unknown target, and puts stand ins where
# libfluxcore and libfluxwebp would go, as those need a c to wasm toolchain and do things xmpp
# does not use. then it runs the codegen steps of the fluxer dev server
set -euo pipefail

app="$(cd "$(dirname "$0")/.." && pwd)"
parser="$app/../fluxer_common/js/fluxer-markdown-parser/rust"

CARGO_TARGET_DIR="$parser/target" cargo build --release --target wasm32-unknown-unknown --manifest-path "$parser/Cargo.toml"
mkdir -p "$app/pkgs/markdown_parser"
cp "$parser/target/wasm32-unknown-unknown/release/fluxer_markdown_parser.wasm" "$app/pkgs/markdown_parser/markdown_parser.wasm"

# an empty but valid wasm module, the build preloads the libfluxcore one
empty_wasm() { printf '\x00asm\x01\x00\x00\x00' > "$1"; }
for lib in libfluxcore libfluxwebp; do
	mkdir -p "$app/pkgs/$lib"
	cp "$app/xmppcord/wasm-stubs/$lib/"* "$app/pkgs/$lib/"
done
empty_wasm "$app/pkgs/libfluxcore/libfluxcore_bg.wasm"
empty_wasm "$app/pkgs/libfluxwebp/libfluxwebp_bg.wasm"
empty_wasm "$app/pkgs/libfluxwebp/libfluxwebp_simd_bg.wasm"

cd "$app"
for step in generate:colors generate:message-layout generate:masks generate:css-types lingui:compile; do
	pnpm "$step"
done
