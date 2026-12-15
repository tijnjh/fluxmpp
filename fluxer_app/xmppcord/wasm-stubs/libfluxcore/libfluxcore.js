// SPDX-License-Identifier: AGPL-3.0-or-later
// xmppcord: stands in for the wasm build of fluxer_app/rust/libfluxcore, which needs a C to wasm
// toolchain. its zstd is for the fluxer gateway, which xmpp replaces. calling it fails loudly
const cut = (name) => () => {
	throw new Error(`libfluxcore.${name} is not in this build`);
};
export default async function init() {
	return {};
}
export const __reset = () => {};
export const __resetLibfluxcoreWasmForMemoryPressure = () => {};
export const compress_zstd_stream_chunk = cut('compress_zstd_stream_chunk');
export const create_zstd_stream_decoder = cut('create_zstd_stream_decoder');
export const create_zstd_stream_encoder = cut('create_zstd_stream_encoder');
export const crop_rotate_rgba_into_buffer = cut('crop_rotate_rgba_into_buffer');
export const decompress_zstd_stream_chunk = cut('decompress_zstd_stream_chunk');
export const free_zstd_stream_decoder = () => {};
export const free_zstd_stream_encoder = () => {};
export const is_animated_image = () => false;
export const sniff_image_format = () => undefined;
