// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: how far we read each chat and room. fluxer gets that from its server, here it is kept in
 * the browser, and shared with our other clients as xep-0490 (message displayed synchronization):
 * the server of the account keeps the stanza-id of the newest message we saw in each chat
 */

import type {Element} from '@xmpp/xml';
import type {Kv} from './Kv';

export const DISPLAYED = 'urn:xmpp:mds:displayed:0';
const SID = 'urn:xmpp:sid:0';

/** how many of the newest messages of a chat can still be found by the ids others name them with */
const KEPT_IDS = 300;
const KEPT_MENTIONS = 100;
const SAVE_AFTER_MS = 500;

/** the ids others name a message with */
export interface Ids {
	/** the stanza-id of the room, or in a direct chat of our own server. xep-0490 names this one */
	server?: string | undefined;
	/** the id a xep-0333 marker names */
	ref?: string | undefined;
}

interface Chat {
	/** read up to this message */
	read?: string;
	/** the newest message seen */
	newest?: string;
	/** unread messages that are for us */
	mentions: Array<string>;
	/** the ids of the newest messages, oldest first */
	ids: Array<Ids & {message: string}>;
	/** the newest message our server knows we read */
	synced?: string;
	/** another client of ours read up to a message that is not here yet */
	pending?: Ids;
	/** marked as unread: what another client read up to here before that does not count */
	unreadSince?: string;
}

const after = (a: string, b: string | undefined) => b === undefined || BigInt(a) > BigInt(b);

/** the stanza-id in an item of the xep-0490 node */
export function displayedIdOf(item: Element) {
	return item.getChild('displayed', DISPLAYED)?.getChild('stanza-id', SID)?.attrs.id as string | undefined;
}

export class ReadPositions {
	private readonly chats = new Map<string, Chat>();
	private readonly unsaved = new Set<string>();
	private timer: ReturnType<typeof setTimeout> | undefined;
	private readonly store: Pick<Kv, 'set' | 'entries'>;

	constructor(store: Pick<Kv, 'set' | 'entries'>) {
		this.store = store;
	}

	async load() {
		for (const [key, chat] of await this.store.entries<Chat>('read:')) this.chats.set(key.slice('read:'.length), chat);
	}

	private chat(jid: string) {
		let chat = this.chats.get(jid);
		if (!chat) {
			chat = {mentions: [], ids: []};
			this.chats.set(jid, chat);
		}
		return chat;
	}

	private changed(jid: string) {
		this.unsaved.add(jid);
		this.timer ??= setTimeout(() => void this.save(), SAVE_AFTER_MS);
	}

	async save() {
		clearTimeout(this.timer);
		this.timer = undefined;
		const chats = [...this.unsaved];
		this.unsaved.clear();
		await Promise.all(
			chats.map((jid) =>
				this.store.set(`read:${jid}`, this.chats.get(jid)).catch((error: unknown) => {
					console.warn('[ReadPositions] could not keep how far a chat was read', error);
				}),
			),
		);
	}

	newest(jid: string) {
		return this.chats.get(jid)?.newest ?? null;
	}

	/** how many unread messages of a chat are for us */
	mentions(jid: string) {
		return this.chats.get(jid)?.mentions.length ?? 0;
	}

	/** every chat that was read at all, for READY */
	states() {
		return [...this.chats].flatMap(([jid, {read, mentions}]) =>
			read || mentions.length ? [{jid, read: read ?? null, mentions: mentions.length}] : [],
		);
	}

	private advance(chat: Chat, message: string) {
		if (!after(message, chat.read)) return false;
		chat.read = message;
		chat.mentions = chat.mentions.filter((mention) => after(mention, message));
		return true;
	}

	/**
	 * the ids of a message. returns the message itself when another client of ours read up to it, and
	 * it was waiting to be found
	 */
	identify(jid: string, message: string, {server, ref}: Ids) {
		if (!server && !ref) return null;
		const chat = this.chat(jid);
		let entry = chat.ids.find((known) => known.message === message);
		if (!entry) {
			entry = {message};
			const at = chat.ids.findIndex((known) => after(known.message, message));
			chat.ids.splice(at < 0 ? chat.ids.length : at, 0, entry);
			chat.ids.splice(0, chat.ids.length - KEPT_IDS);
		}
		if (server) entry.server = server;
		if (ref) entry.ref = ref;
		this.changed(jid);
		const waiting = chat.pending;
		const fromServer = Boolean(server && waiting?.server === server);
		const fromMarker = Boolean(ref && waiting?.ref === ref);
		if (!waiting || !(fromServer || fromMarker)) return null;
		if (fromServer) delete waiting.server;
		if (fromMarker) delete waiting.ref;
		if (fromServer && after(message, chat.synced)) chat.synced = message;
		if (chat.unreadSince && !after(message, chat.unreadSince)) return null;
		return this.advance(chat, message) ? message : null;
	}

	/** a message that is shown in the chat. returns whether it was already counted as unread for us */
	seen(jid: string, message: string, {own, mention}: {own: boolean; mention: boolean}) {
		const chat = this.chat(jid);
		const counted = chat.mentions.includes(message);
		if (after(message, chat.newest)) chat.newest = message;
		// who writes in a chat has read what is above it
		if (own) this.advance(chat, message);
		else if (mention && !counted && after(message, chat.read)) {
			chat.mentions = [...chat.mentions, message].slice(-KEPT_MENTIONS);
		}
		this.changed(jid);
		return counted;
	}

	/** a message was deleted, so it is not for anyone anymore */
	forget(jid: string, message: string) {
		const chat = this.chats.get(jid);
		if (!chat?.mentions.includes(message)) return;
		chat.mentions = chat.mentions.filter((mention) => mention !== message);
		this.changed(jid);
	}

	/**
	 * another client of ours showed the message with these ids. returns the message here when that
	 * moved how far we read
	 */
	displayed(jid: string, {server, ref}: Ids) {
		const chat = this.chat(jid);
		const known = chat.ids.find((entry) => (server && entry.server === server) || (ref && entry.ref === ref));
		if (!known) {
			chat.pending = {...chat.pending, ...(server ? {server} : {ref})};
			this.changed(jid);
			return null;
		}
		if (server && after(known.message, chat.synced)) chat.synced = known.message;
		if (chat.unreadSince && !after(known.message, chat.unreadSince)) return null;
		if (!this.advance(chat, known.message)) return null;
		this.changed(jid);
		return known.message;
	}

	/**
	 * the person read up to a message here, or with `manual` marked what comes after it as unread.
	 * returns what the server does not know yet, to publish and then pass to `published`
	 */
	read(jid: string, message: string, manual: boolean) {
		const chat = this.chat(jid);
		this.changed(jid);
		if (manual) {
			if (chat.read && after(chat.read, message)) chat.unreadSince = chat.read;
			chat.read = message;
			return null;
		}
		delete chat.unreadSince;
		this.advance(chat, message);
		const newest = chat.ids.findLast((entry) => entry.server && !after(entry.message, message));
		if (!newest?.server || !after(newest.message, chat.synced)) return null;
		return {message: newest.message, server: newest.server};
	}

	published(jid: string, message: string) {
		const chat = this.chat(jid);
		if (!after(message, chat.synced)) return;
		chat.synced = message;
		this.changed(jid);
	}
}
