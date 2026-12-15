// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * xmppcord: one signed in xmpp account, as the data and events a fluxer server would give. the
 * roster becomes users and friends, each contact gets a direct message channel, chat messages
 * become MESSAGE_CREATE, chat states TYPING_START and presence PRESENCE_UPDATE. history comes
 * from the archive of the account (xep-0313), and direct messages are encrypted with omemo when
 * the contact has a device for it. ported from session.ts of xmppcord
 */

import {toBase64} from '@app/xmpp/Bytes';
import {channelIdOf, jidOfChannel, messageIdOf, userIdOf} from '@app/xmpp/Ids';
import {type Kv, kvOf} from '@app/xmpp/Kv';
import {DEVICELIST_NODE, OMEMO_NS, Omemo, parseDeviceList} from '@app/xmpp/Omemo';
import {snowflakeToDate} from '@fluxer/snowflake/src/Snowflake';
import {client, xml} from '@xmpp/client';
import type {Client} from '@xmpp/client';
import type {Element} from '@xmpp/xml';

const NS = {
	carbons: 'urn:xmpp:carbons:2',
	forward: 'urn:xmpp:forward:0',
	delay: 'urn:xmpp:delay',
	mam: 'urn:xmpp:mam:2',
	rsm: 'http://jabber.org/protocol/rsm',
	sid: 'urn:xmpp:sid:0',
	roster: 'jabber:iq:roster',
	form: 'jabber:x:data',
	hints: 'urn:xmpp:hints',
	chatStates: 'http://jabber.org/protocol/chatstates',
	eme: 'urn:xmpp:eme:0',
	discoInfo: 'http://jabber.org/protocol/disco#info',
	caps: 'http://jabber.org/protocol/caps',
	pubsubEvent: 'http://jabber.org/protocol/pubsub#event',
};

const CAPS_NODE = 'https://github.com/tijnjh/fluxer';
/** what we tell others we do. +notify makes the server push the omemo devices of contacts */
const FEATURES = [NS.discoInfo, NS.caps, NS.carbons, NS.chatStates, `${DEVICELIST_NODE}+notify`].toSorted();
const FALLBACK = 'this message is encrypted with omemo, which your client does not seem to support';

async function capsVer() {
	const text = `client/web//xmppcord<${FEATURES.join('<')}<`;
	return toBase64(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text)));
}

export interface Account {
	jid: string;
	password: string;
	service: string;
	resource: string;
}

type Listener = (event: string, data: unknown) => void;
type Status = 'online' | 'idle' | 'dnd' | 'offline';

const bare = (jid = '') => (jid.split('/')[0] ?? jid).toLowerCase();
const localOf = (jid: string) => jid.split('@')[0] ?? jid;
const domainOf = (jid: string) => jid.split('@')[1] ?? jid;

const SHOW: Record<string, Status> = {away: 'idle', xa: 'idle', dnd: 'dnd', chat: 'online'};
const RANK: Record<Status, number> = {online: 3, dnd: 2, idle: 1, offline: 0};

/** the websocket of an xmpp server (xep-0156), asked through the dev server since most hosts send no cors */
export async function discoverService(domain: string) {
	try {
		const response = await fetch(`/__xmppcord/discover?domain=${encodeURIComponent(domain)}`);
		if (response.ok) {
			const {url} = (await response.json()) as {url: string | null};
			if (url) return url;
		}
	} catch {}
	// where prosody serves it by default
	return `wss://${domain}/xmpp-websocket`;
}

export class XmppSession {
	readonly me: string;
	private xmpp: Client | null = null;
	private readonly listeners = new Set<Listener>();
	private readonly roster = new Map<string, {name: string | null; subscription: string}>();
	private readonly resources = new Map<string, Map<string, Status>>();
	private readonly collectors = new Map<string, Array<Element>>();
	/** direct message channels fluxer has heard of, so a stranger writing first gets one */
	private readonly knownChannels = new Set<string>();
	private onlineOnce: Promise<void> | null = null;
	private readonly kv: Kv;
	private omemo: Omemo | null = null;
	/** incoming stanzas, one at a time: omemo ratchets must move in the order messages came */
	private queue: Promise<unknown> = Promise.resolve();

	constructor(readonly account: Account) {
		this.me = bare(account.jid);
		this.kv = kvOf(this.me);
	}

	private enqueue<T>(work: () => Promise<T>) {
		const next = this.queue.then(work);
		this.queue = next.catch((error: unknown) => console.warn('[XmppSession]', error));
		return next;
	}

	// the shapes of fluxer-schema

	userOf(jid: string) {
		const name = jid === this.me ? localOf(jid) : (this.roster.get(jid)?.name ?? localOf(jid));
		return {
			id: userIdOf(jid),
			username: localOf(jid),
			discriminator: '0000',
			global_name: name,
			avatar: null,
			avatar_color: null,
			bot: false,
			system: false,
			flags: 0,
		};
	}

	privateUser() {
		const now = new Date().toISOString();
		return {
			...this.userOf(this.me),
			is_staff: false,
			acls: [],
			traits: [],
			email: this.me,
			email_bounced: false,
			has_verified_phone: false,
			bio: null,
			pronouns: null,
			accent_color: null,
			banner: null,
			banner_color: null,
			mfa_enabled: false,
			authenticator_types: [],
			verified: true,
			account_limited: false,
			premium_type: 0,
			premium_since: null,
			premium_until: null,
			required_actions: [],
			nsfw_allowed: false,
			has_dismissed_premium_onboarding: true,
			has_ever_purchased: false,
			has_unread_gift_inventory: false,
			unread_gift_inventory_count: 0,
			pending_bulk_message_deletion: null,
			terms_agreed_at: now,
			privacy_agreed_at: now,
			claimed: true,
			has_password: true,
			date_of_birth_required: false,
			date_of_birth_skippable: false,
			profile_restricted: false,
		};
	}

	channelOf(jid: string) {
		this.knownChannels.add(jid);
		return {id: channelIdOf(jid), type: 1, recipients: [this.userOf(jid)], last_message_id: null, flags: 0};
	}

	private statusOf(jid: string): Status {
		let best: Status = 'offline';
		for (const status of this.resources.get(jid)?.values() ?? []) {
			if (RANK[status] > RANK[best]) best = status;
		}
		return best;
	}

	readyPayload() {
		const contacts = [...this.roster.keys()];
		return {
			session_id: crypto.randomUUID(),
			guilds: [],
			user: this.privateUser(),
			private_channels: contacts.map((jid) => this.channelOf(jid)),
			users: contacts.map((jid) => this.userOf(jid)),
			relationships: contacts
				.filter((jid) => this.roster.get(jid)?.subscription !== 'none')
				.map((jid) => ({id: userIdOf(jid), type: 1, user: this.userOf(jid), nickname: null, since: null})),
			presences: contacts.map((jid) => ({user: {id: userIdOf(jid)}, status: this.statusOf(jid)})),
			read_states: [],
			user_guild_settings: [],
			pinned_dms: [],
			notes: {},
		};
	}

	// events

	subscribe(listener: Listener) {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private emit(event: string, data: unknown) {
		for (const listener of this.listeners) listener(event, data);
	}

	// connection

	/** signs in, fetches the roster and says we are here. a wrong password rejects */
	connect() {
		this.onlineOnce ??= new Promise<void>((resolve, reject) => {
			const [username = '', domain = ''] = this.me.split('@');
			const xmpp = client({
				service: this.account.service,
				domain,
				username,
				password: this.account.password,
				resource: this.account.resource,
			});
			this.xmpp = xmpp;
			xmpp.on('error', (error) => {
				if (error.condition === 'not-authorized') {
					xmpp.reconnect.stop();
					void xmpp.stop();
				}
				reject(error);
			});
			xmpp.on('stanza', (stanza) => this.handle(stanza));
			xmpp.iqCallee.get(NS.discoInfo, 'query', ({stanza}) =>
				xml(
					'query',
					{xmlns: NS.discoInfo, node: stanza.getChild('query', NS.discoInfo)?.attrs.node},
					xml('identity', {category: 'client', type: 'web', name: 'xmppcord'}),
					FEATURES.map((feature) => xml('feature', {var: feature})),
				),
			);
			xmpp.on('online', () => {
				void this.online().then(resolve, reject);
			});
			xmpp.start().catch((error: unknown) => {
				void xmpp.stop();
				reject(error);
			});
		});
		return this.onlineOnce;
	}

	async disconnect() {
		await this.xmpp?.stop().catch(() => {});
		this.xmpp = null;
	}

	private get client() {
		if (!this.xmpp) throw new Error('not connected');
		return this.xmpp;
	}

	private async online() {
		const xmpp = this.client;
		await xmpp
			.send(xml('iq', {type: 'set', id: crypto.randomUUID()}, xml('enable', {xmlns: NS.carbons})))
			.catch(() => {});
		const result = await xmpp.iqCaller.request(xml('iq', {type: 'get'}, xml('query', {xmlns: NS.roster})));
		for (const item of result.getChild('query', NS.roster)?.getChildren('item') ?? []) {
			const jid = bare(item.attrs.jid);
			if (!jid) continue;
			this.roster.set(jid, {name: item.attrs.name ?? null, subscription: item.attrs.subscription ?? 'none'});
		}
		await xmpp.send(xml('presence', {}, xml('c', {xmlns: NS.caps, hash: 'sha-1', node: CAPS_NODE, ver: await capsVer()})));
		// the archive may hold omemo messages, so the keys are ready before fluxer asks for history
		const omemo = new Omemo({me: () => this.me, request: (iq) => xmpp.iqCaller.request(iq, 15_000)}, this.kv);
		try {
			await omemo.start();
			this.omemo = omemo;
		} catch (error) {
			console.warn('[XmppSession] omemo did not start, messages go out unencrypted', error);
		}
	}

	// incoming

	private handle(stanza: Element) {
		if (stanza.is('presence')) {
			this.handlePresence(stanza);
			return;
		}
		if (!stanza.is('message')) return;
		const from = bare(stanza.attrs.from ?? this.me);

		const result = stanza.getChild('result', NS.mam);
		if (result) {
			if (from === this.me) this.collectors.get(result.attrs.queryid ?? '')?.push(result);
			return;
		}
		void this.enqueue(() => this.handleMessageStanza(stanza, from));
	}

	private async handleMessageStanza(stanza: Element, from: string) {
		const event = stanza.getChild('event', NS.pubsubEvent);
		if (event) {
			const items = event.getChild('items');
			if (items?.attrs.node === DEVICELIST_NODE) {
				const list = items.getChild('item')?.getChild('list', OMEMO_NS);
				await this.omemo?.onDeviceList(from, parseDeviceList(list));
			}
			return;
		}

		// a copy of what another client of ours sent or got
		for (const direction of ['sent', 'received']) {
			const carbon = stanza.getChild(direction, NS.carbons);
			if (!carbon) continue;
			if (from !== this.me) return;
			const inner = carbon.getChild('forwarded', NS.forward)?.getChild('message');
			if (inner) await this.handleLive(inner, Date.now());
			return;
		}

		if (stanza.attrs.type === 'error' || stanza.attrs.type === 'groupchat') return;
		const delay = stanza.getChild('delay', NS.delay)?.attrs.stamp;
		await this.handleLive(stanza, delay ? Date.parse(delay) : Date.now());
	}

	private async handleLive(stanza: Element, time: number) {
		const message = await this.messageOf(stanza, time);
		if (message) {
			if (!this.knownChannels.has(message.chat)) {
				this.emit('CHANNEL_CREATE', this.channelOf(message.chat));
			}
			this.emit('MESSAGE_CREATE', message.wire);
			return;
		}
		// a message with no text can still say someone is typing
		const author = bare(stanza.attrs.from);
		if (author !== this.me && stanza.getChild('composing', NS.chatStates)) {
			this.emit('TYPING_START', {channel_id: channelIdOf(author), user_id: userIdOf(author), timestamp: Date.now()});
		}
	}

	/**
	 * a chat message as a fluxer message, with the jid of the chat it is in. an omemo message is
	 * decrypted once and its text kept, as its key is spent after that and the archive keeps
	 * giving the ciphertext back
	 */
	private async messageOf(stanza: Element, time: number, archiveId?: string) {
		const encrypted = stanza.getChild('encrypted', OMEMO_NS);
		let body = stanza.getChildText('body');
		if (!body && !encrypted) return null;
		const from = bare(stanza.attrs.from ?? this.me);
		const outgoing = from === this.me;
		const chat = outgoing ? bare(stanza.attrs.to) : from;
		if (!chat || chat === this.me) return null;
		const stanzaId =
			stanza.getChild('origin-id', NS.sid)?.attrs.id ??
			stanza.attrs.id ??
			stanza.getChildren('stanza-id', NS.sid)[0]?.attrs.id ??
			archiveId ??
			String(time);
		const key = `${chat}/${stanzaId}`;
		const id = messageIdOf(key, time);
		if (encrypted) {
			body = await this.plaintextOf(key, from, encrypted);
			// a key transport message, which only sets up the session
			if (body === null) return null;
		}
		return {chat, wire: this.wireMessage(id, chat, outgoing ? this.me : chat, body ?? '', time)};
	}

	private async plaintextOf(key: string, from: string, encrypted: Element) {
		const known = await this.kv.get<string>(`plain:${key}`);
		if (known !== undefined) return known;
		if (!this.omemo) return '🔒 *encrypted message, omemo is not running*';
		try {
			const text = await this.omemo.decrypt(from, encrypted);
			if (text !== null) await this.kv.set(`plain:${key}`, text);
			return text;
		} catch (error) {
			return `🔒 *could not decrypt: ${error instanceof Error ? error.message : String(error)}*`;
		}
	}

	private wireMessage(id: string, chat: string, author: string, content: string, time: number, nonce?: string) {
		return {
			id,
			channel_id: channelIdOf(chat),
			author: this.userOf(author),
			type: 0,
			flags: 0,
			content,
			timestamp: new Date(time).toISOString(),
			edited_timestamp: null,
			pinned: false,
			mention_everyone: false,
			tts: false,
			mentions: [],
			mention_roles: [],
			embeds: [],
			attachments: [],
			stickers: [],
			reactions: [],
			...(nonce ? {nonce} : {}),
		};
	}

	private handlePresence(stanza: Element) {
		const from = stanza.attrs.from ?? '';
		const jid = bare(from);
		if (!jid || jid === this.me || !this.roster.has(jid)) return;
		const type = stanza.attrs.type;
		if (type && type !== 'unavailable') return;
		const resource = from.split('/').slice(1).join('/');
		const statuses = this.resources.get(jid) ?? new Map<string, Status>();
		if (type === 'unavailable') {
			statuses.delete(resource);
		} else {
			statuses.set(resource, SHOW[stanza.getChildText('show') ?? ''] ?? 'online');
		}
		this.resources.set(jid, statuses);
		this.emit('PRESENCE_UPDATE', {user: {id: userIdOf(jid)}, status: this.statusOf(jid)});
	}

	// requests of the fluxer client

	/**
	 * a page of the history of a direct message, newest first, like GET /channels/:id/messages.
	 * a snowflake holds the time it was made, so before, after and around become time windows of
	 * the archive, cut to the exact message at their edge
	 */
	async listMessages(channelId: string, page: {before: string | null; after: string | null; around: string | null; limit: number}) {
		const jid = jidOfChannel(channelId);
		if (!jid) return [];
		const limit = Math.min(Math.max(page.limit, 1), 100);
		const timeOf = (id: string) => snowflakeToDate(BigInt(id)).toISOString();
		const newer = (a: {id: string}, b: string) => BigInt(a.id) > BigInt(b);
		if (page.around) {
			const half = Math.ceil(limit / 2);
			const [older, later] = await Promise.all([
				this.queryArchive(jid, {end: timeOf(page.around), last: true, max: half + 1}),
				this.queryArchive(jid, {start: timeOf(page.around), last: false, max: half}),
			]);
			const byId = new Map([...older, ...later].map((message) => [message.id, message]));
			return [...byId.values()].toSorted((a, b) => (newer(a, b.id) ? -1 : 1));
		}
		if (page.after) {
			const after = page.after;
			const later = await this.queryArchive(jid, {start: timeOf(after), last: false, max: limit + 1});
			return later.filter((message) => newer(message, after)).slice(0, limit).reverse();
		}
		const before = page.before;
		const older = await this.queryArchive(jid, before ? {end: timeOf(before), last: true, max: limit + 1} : {last: true, max: limit});
		return (before ? older.filter((message) => !newer(message, before) && message.id !== before) : older).slice(-limit).reverse();
	}

	/** messages of the archive with a jid, oldest first: the first or the last page of a time window */
	private async queryArchive(jid: string, window: {start?: string; end?: string; last: boolean; max: number}) {
		const queryid = crypto.randomUUID();
		const collected: Array<Element> = [];
		this.collectors.set(queryid, collected);
		const field = (name: string, value: string) => xml('field', {var: name}, xml('value', {}, value));
		try {
			await this.client.iqCaller.request(
				xml(
					'iq',
					{type: 'set'},
					xml(
						'query',
						{xmlns: NS.mam, queryid},
						xml(
							'x',
							{xmlns: NS.form, type: 'submit'},
							xml('field', {var: 'FORM_TYPE', type: 'hidden'}, xml('value', {}, NS.mam)),
							field('with', jid),
							window.start ? field('start', window.start) : null,
							window.end ? field('end', window.end) : null,
						),
						xml('set', {xmlns: NS.rsm}, xml('max', {}, String(window.max)), window.last ? xml('before') : null),
					),
				),
				30_000,
			);
		} finally {
			this.collectors.delete(queryid);
		}
		// in the queue, so an archived message and its live copy are never decrypted at once
		return this.enqueue(async () => {
			const out = [];
			for (const result of collected) {
				const forwarded = result.getChild('forwarded', NS.forward);
				const inner = forwarded?.getChild('message');
				const stamp = forwarded?.getChild('delay', NS.delay)?.attrs.stamp;
				if (!inner || !stamp) continue;
				// oxlint-disable-next-line no-await-in-loop -- in order, for the omemo ratchets
				const message = await this.messageOf(inner, Date.parse(stamp), result.attrs.id);
				if (message) out.push(message.wire);
			}
			return out;
		});
	}

	async sendMessage(channelId: string, content: string, nonce?: string) {
		const jid = jidOfChannel(channelId);
		if (!jid) throw new Error(`no chat for channel ${channelId}`);
		const stanzaId = crypto.randomUUID();
		const time = Date.now();
		const children = [xml('origin-id', {xmlns: NS.sid, id: stanzaId}), xml('active', {xmlns: NS.chatStates})];
		// encrypted whenever they have an omemo device, as conversations does
		if (this.omemo && (await this.omemo.supports(jid))) {
			children.push(
				await this.omemo.encrypt([jid], content),
				xml('encryption', {xmlns: NS.eme, namespace: OMEMO_NS, name: 'OMEMO'}),
				xml('store', {xmlns: NS.hints}),
				xml('body', {}, FALLBACK),
			);
			// our own copy is not encrypted for this device, so its text is kept for the archive
			await this.kv.set(`plain:${jid}/${stanzaId}`, content);
		} else {
			children.push(xml('body', {}, content));
		}
		await this.client.send(xml('message', {to: jid, type: 'chat', id: stanzaId}, ...children));
		const message = this.wireMessage(messageIdOf(`${jid}/${stanzaId}`, time), jid, this.me, content, time, nonce);
		this.emit('MESSAGE_CREATE', message);
		return message;
	}

	/** fluxer posts typing every few seconds while you type, xmpp needs composing once per burst */
	async sendTyping(channelId: string) {
		const jid = jidOfChannel(channelId);
		if (!jid) return;
		await this.client.send(
			xml(
				'message',
				{to: jid, type: 'chat'},
				xml('composing', {xmlns: NS.chatStates}),
				xml('no-store', {xmlns: NS.hints}),
			),
		);
	}
}

export const serverOf = domainOf;
