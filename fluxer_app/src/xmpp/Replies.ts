// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: replies (xep-0461). a reply names the message it answers, and for clients that do not
 * know replies it repeats that message as a quote in its body, which it marks as a fallback
 * (xep-0428). we leave the quote out when we show the answered message, and keep it when we cant,
 * so it is always there once
 */

import type {Element} from '@xmpp/xml';

export const REPLY = 'urn:xmpp:reply:0';
export const FALLBACK = 'urn:xmpp:fallback:0';

/** the message a stanza answers, if it does: the id it goes by, and who wrote it */
export function replyOf(stanza: Element) {
	const reply = stanza.getChild('reply', REPLY);
	const id = reply?.attrs.id as string | undefined;
	return reply && id ? {id, to: reply.attrs.to as string | undefined} : null;
}

/** the body without the quote of the answered message. positions count code points (xep-0426) */
export function withoutFallback(stanza: Element, body: string) {
	const fallback = stanza.getChildren('fallback', FALLBACK).find((child) => child.attrs.for === REPLY);
	if (!fallback) return body;
	const parts = fallback.children.filter((child): child is Element => typeof child !== 'string');
	const range = parts.find((child) => child.name === 'body');
	// with nothing in it, or a body with no positions, all of the body is fallback
	if (!range) return parts.length ? body : '';
	const {start, end} = range.attrs;
	if (start === undefined && end === undefined) return '';
	const chars = Array.from(body);
	const from = Number(start);
	const to = Number(end);
	if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from > to || to > chars.length) return body;
	const rest = chars.slice(0, from).join('') + chars.slice(to).join('');
	return from === 0 ? rest.replace(/^\n+/, '') : rest;
}

/** a reply that shows its quote until the message it answers is here */
export interface Waiting {
	channel: string;
	/** the message that is the reply */
	reply: string;
	/** its text without the quote */
	text: string;
}

/** the messages here that can be answered, by the ids a reply can name them with */
export class ReplyTargets {
	private readonly targets = new Map<string, string>();
	private readonly names = new Map<string, string>();
	private readonly waiting = new Map<string, Array<Waiting>>();

	/** `names` starts with the one we name it with. returns the replies that waited for it */
	add(chat: string, names: Array<string>, message: string) {
		const [name] = names;
		if (name && !this.names.has(message)) this.names.set(message, name);
		const waited: Array<Waiting> = [];
		for (const id of new Set(names)) {
			const key = `${chat}/${id}`;
			if (!this.targets.has(key)) this.targets.set(key, message);
			waited.push(...(this.waiting.get(key) ?? []));
			this.waiting.delete(key);
		}
		return waited;
	}

	find(chat: string, id: string) {
		return this.targets.get(`${chat}/${id}`);
	}

	/** what a reply to a message names it with. a room message only has that once the room echoed it */
	nameOf(message: string) {
		return this.names.get(message);
	}

	wait(chat: string, id: string, reply: Waiting) {
		const key = `${chat}/${id}`;
		this.waiting.set(key, [...(this.waiting.get(key) ?? []), reply]);
	}
}
