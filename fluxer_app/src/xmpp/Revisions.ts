// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: edits (xep-0308) and deletions (xep-0424, and xep-0425 by a moderator) of messages. each
 * is a message of its own that names an earlier one, and can reach us before that one does, as an
 * older page of history loads after a newer one. so they are kept by the name they use, and laid
 * over a message once both are here
 */

import type {Element} from '@xmpp/xml';
import type {Kv} from './Kv';

export const CORRECTION = 'urn:xmpp:message-correct:0';
export const RETRACTION = 'urn:xmpp:message-retract:1';
export const OCCUPANT_ID = 'urn:xmpp:occupant-id:0';
const MODERATION = 'urn:xmpp:message-moderate:1';

/** who sent something. in a direct chat their jid, in a room also the nickname, which can change hands */
export interface Author {
	jid?: string | undefined;
	nick?: string | undefined;
	occupant?: string | undefined;
}

export interface Revision {
	/** null for a moderator of the room */
	by: Author | null;
	time: number;
	/** the new text, or null when the message is deleted */
	text: string | null;
	/** the new text with the quote of the answered message, for when that one cant be shown */
	quoted?: string | undefined;
	encrypted?: boolean;
}

export interface Named {
	chat: string;
	/** the ids its sender gave it. the first is the one an edit of it names */
	names: Array<string>;
	/** the id its room gave it, which a deletion and a moderator name */
	roomId?: string | undefined;
	author: Author;
}

export interface Revisable extends Named {
	wire: {id: string; channel_id: string; content: string; author: {id: string}};
}

const agree = (a: string | undefined, b: string | undefined) => !a || !b || a === b;

/** only the one who sent a message may change it */
export function sameAuthor(a: Author, b: Author) {
	return a.nick === b.nick && agree(a.jid, b.jid) && agree(a.occupant, b.occupant);
}

/** the message a stanza deletes, if it does. `moderated` when a moderator of the room did that */
export function retractionOf(stanza: Element) {
	const retract = stanza.getChild('retract', RETRACTION);
	if (retract?.attrs.id) {
		return {id: retract.attrs.id as string, moderated: Boolean(retract.getChild('moderated', MODERATION))};
	}
	// the first version of both, which some servers and clients still send
	const fastened = stanza.getChild('apply-to', 'urn:xmpp:fasten:0');
	const id = fastened?.attrs.id as string | undefined;
	if (!fastened || !id) return null;
	if (fastened.getChild('moderated', 'urn:xmpp:message-moderate:0')) return {id, moderated: true};
	if (fastened.getChild('retract', 'urn:xmpp:message-retract:0')) return {id, moderated: false};
	return null;
}

export class Revisions {
	private readonly messages = new Map<string, Revisable>();
	/** `chat/name` to the ids of the messages that go by that name */
	private readonly named = new Map<string, Set<string>>();
	/** `chat/name` to what was done to the message of that name, one for each who did something */
	private readonly revisions = new Map<string, Array<Revision>>();
	private readonly loading = new Map<string, Promise<void>>();

	private readonly store: Pick<Kv, 'set' | 'entries'>;

	constructor(store: Pick<Kv, 'set' | 'entries'>) {
		this.store = store;
	}

	/** what was done to the messages of a chat before this page load */
	load(chat: string) {
		let loading = this.loading.get(chat);
		if (!loading) {
			loading = this.store.entries<Array<Revision>>(`revision:${chat}/`).then(
				(entries) => {
					for (const [key, list] of entries) this.revisions.set(key.slice('revision:'.length), list);
				},
				(error: unknown) => console.warn('[Revisions] could not load edits and deletions', error),
			);
			this.loading.set(chat, loading);
		}
		return loading;
	}

	private index(chat: string, name: string, message: string) {
		const key = `${chat}/${name}`;
		this.named.set(key, (this.named.get(key) ?? new Set()).add(message));
	}

	/** keeps a message, so what is done to it later finds it */
	remember(message: Revisable) {
		const id = message.wire.id;
		this.messages.set(id, message);
		for (const name of message.names) this.index(message.chat, name, id);
		if (message.roomId) this.index(message.chat, message.roomId, id);
	}

	/** the room said which id it gave a message of ours */
	echoed(message: string, roomId: string, occupant: string | undefined) {
		const known = this.messages.get(message);
		if (!known) return;
		this.remember({...known, roomId, author: {...known.author, occupant}});
	}

	message(channel: string, id: string) {
		const known = this.messages.get(id);
		return known?.wire.channel_id === channel ? known : undefined;
	}

	/** the ids of the messages of this author that go by a name */
	ids(chat: string, name: string, author: Author) {
		return [...(this.named.get(`${chat}/${name}`) ?? [])].filter((id) =>
			sameAuthor(this.messages.get(id)!.author, author),
		);
	}

	/** what became of a message: its deletion, its newest edit, or nothing */
	latest({chat, names, roomId, author}: Named) {
		let edit: Revision | undefined;
		for (const name of new Set(roomId ? [...names, roomId] : names)) {
			for (const revision of this.revisions.get(`${chat}/${name}`) ?? []) {
				// a moderator names a message by the id of the room only
				if (revision.by ? !sameAuthor(revision.by, author) : name !== roomId) continue;
				if (revision.text === null) return revision;
				if (!edit || revision.time > edit.time) edit = revision;
			}
		}
		return edit;
	}

	of(message: string) {
		const known = this.messages.get(message);
		return known && this.latest(known);
	}

	/**
	 * keeps what was done to the message named `name`, and returns the known messages that changed by
	 * it. `now` is for what just happened, which is newer than anything kept, whatever the clocks say
	 */
	async add(chat: string, name: string, revision: Revision, now = false) {
		await this.load(chat);
		const key = `${chat}/${name}`;
		const list = [...(this.revisions.get(key) ?? [])];
		const at = list.findIndex(({by}) => (by && revision.by ? sameAuthor(by, revision.by) : by === revision.by));
		const old = list[at];
		// a deletion is final, and an edit only gives way to a newer one
		if (old?.text === null) return [];
		if (old && revision.text !== null && !now && old.time > revision.time) return [];
		const time = old && now ? Math.max(revision.time, old.time + 1) : revision.time;
		const affected = [...(this.named.get(key) ?? [])];
		const before = affected.map((id) => this.of(id)?.text);
		if (old) list[at] = {...revision, time};
		else list.push(revision);
		this.revisions.set(key, list);
		await this.store.set(`revision:${key}`, list).catch((error: unknown) => {
			console.warn('[Revisions] could not keep an edit or deletion', error);
		});
		return affected.filter((id, index) => this.of(id)?.text !== before[index]).map((id) => this.messages.get(id)!);
	}
}
