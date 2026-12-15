// SPDX-License-Identifier: AGPL-3.0-or-later
// xmppcord: stands in for the wasm build of fluxer_app/rust/libfluxwebp, which needs a C to wasm
// toolchain for libwebp. calling it fails loudly
const cut = (name) => {
	throw new Error(`libfluxwebp.${name} is not in this build`);
};
export default async function init() {
	return {};
}
export class AnimDecoder {
	constructor() {
		cut('AnimDecoder');
	}
}
export class AnimEncoder {
	constructor() {
		cut('AnimEncoder');
	}
}
export const webp_probe = () => cut('webp_probe');
