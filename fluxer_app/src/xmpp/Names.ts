// SPDX-License-Identifier: AGPL-3.0-or-later

// xmppcord: a message names people in plain text, as gajim does. a ping of fluxer holds an id that
// only this browser knows

/** a name as you write it to a person: `bob, ` where the message starts, and `bob ` further on */
export const addressing = (name: string, atStart: boolean) => `${name}${atStart ? ',' : ''} `;

/** whether a text has one of these names in it, in any case, but not as a part of a word or a link */
export function hasName(text: string, names: Array<string>) {
	return names.some((name) => {
		const word = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		return word !== '' && new RegExp(`(?:^|[^\\p{L}\\p{N}_/'-])${word}(?![\\p{L}\\p{N}_])`, 'iu').test(text);
	});
}
