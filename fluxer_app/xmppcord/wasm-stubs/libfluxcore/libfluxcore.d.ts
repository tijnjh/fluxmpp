// SPDX-License-Identifier: AGPL-3.0-or-later
// xmppcord: types for the stand in, see libfluxcore.js
export type InitOutput = Record<string, unknown>;
export default function init(input?: unknown): Promise<InitOutput>;
export declare const __reset: () => void;
export declare const __resetLibfluxcoreWasmForMemoryPressure: () => void;
export declare const compress_zstd_stream_chunk: (encoder: number, input: Uint8Array) => Uint8Array;
export declare const create_zstd_stream_decoder: () => number;
export declare const create_zstd_stream_encoder: (level: number) => number;
export declare const crop_rotate_rgba_into_buffer: (...args: Array<unknown>) => void;
export declare const decompress_zstd_stream_chunk: (decoder: number, input: Uint8Array) => Uint8Array;
export declare const free_zstd_stream_decoder: (decoder: number) => void;
export declare const free_zstd_stream_encoder: (encoder: number) => void;
export declare const is_animated_image: (bytes: Uint8Array) => boolean;
export declare const sniff_image_format: (bytes: Uint8Array) => string | undefined;
