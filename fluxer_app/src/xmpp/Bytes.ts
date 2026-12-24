// SPDX-License-Identifier: AGPL-3.0-or-later
// fluxmpp: from src/lib/bytes.ts of the earlier client

// by hand rather than Uint8Array.toBase64 and friends, which older browsers lack
export function toBase64(bytes: ArrayBuffer | Uint8Array) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(text: string) {
  return fromBinaryString(atob(text.replaceAll(/\s/g, "")));
}

export function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function fromHex(text: string) {
  if (text.length % 2 !== 0 || /[^0-9a-f]/i.test(text)) throw new Error("not a hex string");
  const out = new Uint8Array(text.length / 2);
  for (let index = 0; index < out.length; index++) out[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16);
  return out;
}

/** libsignal hands ciphertext out as a string of char codes 0..255 */
export function fromBinaryString(text: string) {
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

export function concat(...parts: Array<Uint8Array>) {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** a copy in its own buffer, which webcrypto and libsignal want */
export function buffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer;
}
