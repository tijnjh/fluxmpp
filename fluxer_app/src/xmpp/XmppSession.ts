// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: one signed in xmpp account, as the data and events a fluxer server would give. the
 * roster becomes users and friends, each contact gets a direct message channel, and each joined
 * room a community (see Rooms.ts). messages become MESSAGE_CREATE, chat states TYPING_START and
 * presence PRESENCE_UPDATE. history comes from the archive of the account or of the room
 * (xep-0313), and messages are encrypted with omemo when the contact has a device for it, or the
 * room is private. ported from session.ts of the earlier client
 */

import {mergeBySentTime, sentAt} from '@app/features/messaging/utils/MessagePaginationUtils';
import {formatMessageQuote} from '@app/features/messaging/utils/MessageQuoteUtils';
import {AVATAR_METADATA, Avatars, photoOf} from '@app/xmpp/Avatars';
import {toBase64} from '@app/xmpp/Bytes';
import {
	decryptFailedNotice,
	fileFailedNotice,
	omemoNotRunningNotice,
	roomSenderUnknownNotice,
} from '@app/xmpp/EncryptionNotice';
import {HistoryBackup} from '@app/xmpp/HistoryBackup';
import {channelIdOf, guildIdOf, jidOfChannel, jidOfUser, messageIdOf, userIdOf} from '@app/xmpp/Ids';
import {bare, domainOf, localOf, resourceOf, type Status, statusOfShow} from '@app/xmpp/Jid';
import {type Kv, kvOf} from '@app/xmpp/Kv';
import {Media, mediaUrlOf} from '@app/xmpp/Media';
import {isEncrypted, setEncrypted} from '@app/xmpp/MessageEncryption';
import {hasName} from '@app/xmpp/Names';
import {DEVICELIST_NODE, OMEMO_NS, Omemo, parseDeviceList} from '@app/xmpp/Omemo';
import {OmemoKeys} from '@app/xmpp/OmemoKeys';
import {type Room, Rooms, type UserWire} from '@app/xmpp/Rooms';
import {Settings} from '@app/xmpp/Settings';
import XmppActivity from '@app/xmpp/XmppActivity';
import {snowflakeToDate} from '@fluxer/snowflake/src/Snowflake';
import type {Client} from '@xmpp/client';
import {client, xml} from '@xmpp/client';
import type {Element} from '@xmpp/xml';
import {Interactions, REACTIONS} from './Interactions';
import {DISPLAYED, displayedIdOf, ReadPositions} from './ReadPositions';
import {MARKERS, ReadReceipts} from './ReadReceipts';
import {FALLBACK, REPLY, ReplyTargets, replyOf, withoutFallback} from './Replies';
import {type Author, CORRECTION, OCCUPANT_ID, RETRACTION, type Revision, Revisions, retractionOf} from './Revisions';
import {TrustRequests} from './TrustRequests';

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
	muc: 'http://jabber.org/protocol/muc',
	mucUser: 'http://jabber.org/protocol/muc#user',
	conference: 'jabber:x:conference',
	bookmarks: 'urn:xmpp:bookmarks:1',
	oob: 'jabber:x:oob',
	pubsub: 'http://jabber.org/protocol/pubsub',
};

const CAPS_NODE = 'https://github.com/tijnjh/fluxer';
/** what we tell others we do. +notify makes the server push omemo devices and bookmark changes */
const FEATURES = [
	NS.discoInfo,
	NS.caps,
	NS.carbons,
	NS.chatStates,
	MARKERS,
	NS.muc,
	NS.conference,
	NS.oob,
	CORRECTION,
	RETRACTION,
	REPLY,
	`${DISPLAYED}+notify`,
	`${DEVICELIST_NODE}+notify`,
	`${AVATAR_METADATA}+notify`,
	`${NS.bookmarks}+notify`,
].toSorted();
const OMEMO_FALLBACK = 'this message is encrypted with omemo, which your client does not seem to support';
const DELETED_FALLBACK = 'a message was deleted, which your client does not seem to support';
/** how many archive pages one request of fluxer may page through to fill its page */
const ARCHIVE_PAGES = 10;
/** how far the clock of this device and of the server can be apart at the edge of a page */
const CLOCK_SLACK_MS = 5000;

const archivedMessage = (result: Element) => result.getChild('forwarded', NS.forward)?.getChild('message');

/**
 * whether an archived stanza can become a fluxer message: it has a body or an omemo payload.
 * receipts, markers, chat states and omemo key transports are left out before paging on, and so are
 * edits and deletions, which only change another message
 */
function isShownInArchive(result: Element) {
	const message = archivedMessage(result);
	if (!message || message.getChild('replace', CORRECTION) || retractionOf(message)) return false;
	if (message.getChildText('body')) return true;
	return Boolean(message.getChild('encrypted', OMEMO_NS)?.getChildText('payload'));
}

function isEditInArchive(result: Element) {
	const message = archivedMessage(result);
	return Boolean(message?.getChild('replace', CORRECTION)) && !retractionOf(message!);
}

async function capsVer() {
	const text = `client/web//fluxmpp<${FEATURES.join('<')}<`;
	return toBase64(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text)));
}

export interface Account {
	jid: string;
	password: string;
	service: string;
	resource: string;
}

type Listener = (event: string, data: unknown) => void;

/** what makes a message of fluxer a reply */
type Answering = {message_reference?: {message_id: string} | undefined; referenced_message?: unknown};
/** what we send to make a message a reply: the element, and the quote for clients without replies */
type ReplyHead = {id: string | undefined; to: string; quote: string};

const replyFields = (channel: string, message: string) => ({
	type: 19,
	message_reference: {channel_id: channel, message_id: message, type: 0},
});

const RANK: Record<Status, number> = {online: 3, dnd: 2, idle: 1, offline: 0};

/** this app sent pings with an id of this browser before. here is the name of the person instead */
function withoutPings(text: string) {
	return text.replace(/<@!?(\d+)>/g, (ping, id: string) => {
		const jid = jidOfUser(id);
		return jid ? resourceOf(jid) || localOf(jid) : ping;
	});
}

/** the websocket of an xmpp server (xep-0156), asked through the dev server since most hosts send no cors */
export async function discoverService(domain: string) {
	try {
		const response = await fetch(`/__fluxmpp/discover?domain=${encodeURIComponent(domain)}`);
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
	readonly rooms: Rooms;
	readonly avatars: Avatars;
	private readonly media: Media;
	private xmpp: Client | null = null;
	private readonly listeners = new Set<Listener>();
	private readonly roster = new Map<string, {name: string | null; subscription: string}>();
	private readonly resources = new Map<string, Map<string, Status>>();
	/** archive queries waiting for their results, which come from the archive they asked */
	private readonly collectors = new Map<string, {from: string; results: Array<Element>}>();
	/** direct message channels fluxer has heard of, so a stranger writing first gets one */
	private readonly knownChannels = new Set<string>();
	/** when a message was first seen, so its live copy and its archived one get the same id */
	private readonly delivered = new Set<string>();
	/** the pages up to the present that are in the making, with the live messages since they were asked for */
	private readonly openPages = new Set<{channelId: string; live: Array<{id: string}>}>();
	private lastResponse = 0;
	private readonly firstSeen = new Map<string, number>();
	/** what we sent to rooms, whose echo fluxer must not get as a second message */
	private readonly sentToRooms = new Set<string>();
	/** rooms whose messages fluxer has asked for, so it holds them and they must have no holes */
	private readonly openedRooms = new Set<string>();
	private readonly started = Date.now();
	private readonly lifecycle = new AbortController();
	private heartbeat?: ReturnType<typeof setInterval>;
	private probe: Promise<void> | null = null;
	private syncing = false;
	private ready = false;
	private onlineOnce: Promise<void> | null = null;
	private readonly kv: Kv;
	private omemo: Omemo | null = null;
	readonly keys: OmemoKeys;
	readonly settings: Settings;
	private history: HistoryBackup | null = null;
	private readonly revisions: Revisions;
	private readonly positions: ReadPositions;
	private readonly trust: TrustRequests;
	private readonly replies = new ReplyTargets();
	/** by message: how the replies here were sent, which an edit of one has to say again */
	private readonly replyHeads = new Map<string, ReplyHead>();
	/** incoming stanzas, one at a time: omemo ratchets must move in the order messages came */
	private queue: Promise<unknown> = Promise.resolve();

	constructor(readonly account: Account) {
		this.me = bare(account.jid);
		this.kv = kvOf(this.me);
		this.settings = new Settings(this.kv);
		this.revisions = new Revisions(this.kv);
		this.positions = new ReadPositions(this.kv);
		const request = (iq: Element, timeout = 15_000) => this.client.iqCaller.request(iq, timeout);
		this.rooms = new Rooms({
			me: this.me,
			kv: this.kv,
			client: () => this.client,
			emit: (event, data) => this.emit(event, data),
			userOf: (jid) => this.userOf(jid),
			isContact: (jid) => this.roster.has(jid),
			avatarOf: (key) => this.avatars.hashOf(key),
			lastMessageOf: (jid) => this.positions.newest(jid),
			photo: (key, hash) => this.photo(key, hash),
		});
		this.avatars = new Avatars({
			me: this.me,
			kv: this.kv,
			request,
			realJid: (room, nick) => this.rooms.realJidOf(room, nick),
			changed: (key) => this.avatarChanged(key),
		});
		this.media = new Media({me: this.me, kv: this.kv, request});
		this.keys = new OmemoKeys({
			me: this.me,
			omemo: () => this.omemo,
			online: () => this.checkConnection(),
			send: (stanza) => this.client.send(stanza),
			enqueue: (work) => this.enqueue(work),
		});
		this.trust = new TrustRequests(this.kv, {
			fingerprint: () => this.omemo?.fingerprint ?? null,
			introduce: (jid) => this.keys.reset(jid),
		});
	}

	private enqueue<T>(work: () => Promise<T>) {
		const next = this.queue.then(work);
		this.queue = next.catch((error: unknown) => console.warn('[XmppSession]', error));
		return next;
	}

	// the shapes of fluxer-schema

	userOf(jid: string): UserWire {
		const name = jid === this.me ? localOf(jid) : (this.roster.get(jid)?.name ?? localOf(jid));
		return {
			id: userIdOf(jid),
			username: localOf(jid),
			discriminator: '0000',
			global_name: name,
			avatar: this.avatars.hashOf(jid),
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
		const lastMessage = this.positions.newest(jid);
		return {id: channelIdOf(jid), type: 1, recipients: [this.userOf(jid)], last_message_id: lastMessage, flags: 0};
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
			guilds: this.rooms.guilds(),
			user: this.privateUser(),
			user_settings: this.settings.wire(),
			private_channels: contacts.map((jid) => this.channelOf(jid)),
			users: contacts.map((jid) => this.userOf(jid)),
			relationships: contacts
				.filter((jid) => this.roster.get(jid)?.subscription !== 'none')
				.map((jid) => ({id: userIdOf(jid), type: 1, user: this.userOf(jid), nickname: null, since: null})),
			presences: contacts.map((jid) => ({user: {id: userIdOf(jid)}, status: this.statusOf(jid)})),
			read_states: this.positions.states().map(({jid, read, mentions}) => ({
				id: channelIdOf(jid),
				last_message_id: read,
				mention_count: mentions,
			})),
			user_guild_settings: this.settings.roomsWire(),
			pinned_dms: [],
			notes: {},
		};
	}

	// events

	subscribe(listener: Listener) {
		this.listeners.add(listener);
		void this.catchUp();
		return () => {
			this.listeners.delete(listener);
		};
	}

	private emit(event: string, data: unknown) {
		if (event === 'MESSAGE_CREATE' && this.listeners.size) {
			const {id} = data as {id: string};
			if (this.delivered.has(id)) return;
			this.delivered.add(id);
		}
		if (event === 'MESSAGE_CREATE') {
			const message = data as {id: string; channel_id: string};
			for (const page of this.openPages) if (page.channelId === message.channel_id) page.live.push(message);
		}
		for (const listener of this.listeners) listener(event, data);
	}

	// connection

	/** signs in, fetches the roster, says we are here and joins the bookmarked rooms. a wrong password rejects */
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
			XmppActivity.attach(this);
			xmpp.on('error', (error) => {
				if (error.condition === 'not-authorized') {
					XmppActivity.setConnection(this, 'rejected');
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
					xml('identity', {category: 'client', type: 'web', name: 'fluxmpp'}),
					FEATURES.map((feature) => xml('feature', {var: feature})),
				),
			);
			xmpp.on('disconnect', () => {
				this.ready = false;
				this.lastResponse = 0;
				if (XmppActivity.connection !== 'rejected') XmppActivity.setConnection(this, 'offline');
			});
			xmpp.streamManagement.on('resumed', () => {
				this.ready = true;
				XmppActivity.setConnection(this, 'online');
				queueMicrotask(() => void this.catchUp());
			});
			xmpp.on('online', () => {
				void this.enqueue(() => this.online()).then(
					() => {
						if (xmpp.status !== 'online') return;
						this.lastResponse = Date.now();
						this.ready = true;
						XmppActivity.setConnection(this, 'online');
						resolve();
						void this.catchUp();
					},
					(error: unknown) => {
						reject(error);
						if (xmpp.status === 'online') void xmpp.disconnect().catch(() => {});
					},
				);
			});
			const options = {signal: this.lifecycle.signal};
			window.addEventListener('online', this.wake, options);
			window.addEventListener('pageshow', this.wake, options);
			document.addEventListener('visibilitychange', this.wake, options);
			this.heartbeat = setInterval(this.wake, 60_000);
			xmpp.start().catch((error: unknown) => {
				void xmpp.stop();
				reject(error);
			});
		});
		return this.onlineOnce;
	}

	private wake = () => {
		if (document.hidden || !this.ready) return;
		void this.checkConnection(true).then(
			() => this.catchUp(),
			() => {},
		);
	};

	private checkConnection(force = false) {
		if (this.probe) return this.probe;
		const xmpp = this.client;
		if (!this.ready || xmpp.status !== 'online') return Promise.reject(new Error('XMPP is reconnecting'));
		if (!force && Date.now() - this.lastResponse < 15_000) return Promise.resolve();
		// A suspended browser can still report an open socket after the server dropped it.
		const socket = xmpp.socket;
		this.probe = xmpp.iqCaller
			.request(xml('iq', {type: 'get'}, xml('query', {xmlns: NS.discoInfo})), 8000)
			.then(() => {
				this.lastResponse = Date.now();
			})
			.catch((error: unknown) => {
				// A stanza error still proves the server is reachable.
				if (error instanceof Error && error.name === 'StanzaError') return;
				if (this.xmpp === xmpp && xmpp.socket === socket && xmpp.status === 'online')
					void xmpp.disconnect().catch(() => {});
				throw error;
			})
			.finally(() => {
				this.probe = null;
			});
		return this.probe;
	}

	private async catchUp() {
		if (!this.ready || !this.listeners.size || this.syncing) return;
		this.syncing = true;
		const task = XmppActivity.begin('syncing the messages you missed');
		try {
			if (!this.omemo) await this.enqueue(() => this.startOmemo());
			// No "with" filter on the account archive, so new correspondents are included.
			// a room is only fetched once it was opened. the others load when you open them
			const chats = ['', ...[...this.openedRooms].filter((jid) => this.rooms.has(jid))];
			const failed: Array<string> = [];
			for (const [index, jid] of chats.entries()) {
				if (!this.ready || !this.listeners.size) return;
				const name = jid ? this.rooms.nameOf(jid) : 'direct messages';
				task.update(`syncing the messages you missed: ${name} (${index + 1} of ${chats.length})`);
				// oxlint-disable-next-line no-await-in-loop -- keep archive traffic bounded
				const replay = this.rooms.whenJoined(jid).then(() => this.replay(jid));
				await replay.catch((error: unknown) => {
					console.warn('[XmppSession] archive sync failed', jid, error);
					failed.push(name);
				});
			}
			if (failed.length)
				XmppActivity.fail(
					`could not sync the missed messages of ${failed.join(', ')}. they load when you open the chat, or try again by reopening the tab`,
				);
		} finally {
			task.end();
			this.syncing = false;
		}
	}

	private async replay(jid: string) {
		const key = `archive-sync:${jid}`;
		const previous = await this.kv.get<number>(key);
		const end = Date.now();
		if (previous === undefined) await this.kv.set(key, this.started);
		const start = new Date((previous ?? this.started) - 5000).toISOString();
		const range = {start, end: new Date(end).toISOString(), last: false, max: 100};
		const cursors = new Set<string>();
		let cursor: string | null = null;
		while (this.ready && this.listeners.size) {
			const page = await this.queryArchivePage(jid, Boolean(jid), range, cursor);
			for (const result of page.results) {
				const forwarded = result.getChild('forwarded', NS.forward);
				const inner = forwarded?.getChild('message');
				const time = Date.parse(forwarded?.getChild('delay', NS.delay)?.attrs.stamp ?? '');
				if (!inner || !Number.isFinite(time) || inner.attrs.type === 'error') continue;
				if (Boolean(jid) !== (inner.attrs.type === 'groupchat')) continue;
				if (jid && bare(inner.attrs.from) !== jid) continue;
				if (!this.omemo && inner.getChild('encrypted', OMEMO_NS)) throw new Error('waiting for OMEMO');
				// one by one, so the chat you open does not wait for all of them
				// oxlint-disable-next-line no-await-in-loop -- in order, for the omemo ratchets
				await this.enqueue(() => this.handleLive(inner, time, result.attrs.id));
			}
			if (!this.ready || !this.listeners.size) return;
			if (page.complete || !page.results.length) {
				await this.kv.set(key, end);
				return;
			}
			if (!page.last || cursors.has(page.last)) throw new Error('archive cursor did not advance');
			cursors.add(page.last);
			cursor = page.last;
		}
	}

	/** at logout: this browser leaves the omemo device list, so senders stop encrypting for it */
	async retire() {
		if (!this.ready) return;
		await this.omemo
			?.retire()
			.catch((error: unknown) => console.warn('[XmppSession] could not retire the omemo device', error));
	}

	async disconnect() {
		this.lifecycle.abort();
		XmppActivity.detach(this);
		clearInterval(this.heartbeat);
		this.ready = false;
		this.xmpp?.reconnect.stop();
		await this.xmpp?.stop().catch(() => {});
		this.xmpp = null;
	}

	private get client() {
		if (!this.xmpp) throw new Error('not connected');
		return this.xmpp;
	}

	private async online() {
		const xmpp = this.client;
		// the pictures of the last session, so READY already has them
		const restored = this.avatars.restore().catch(() => {});
		const positions = this.positions.load().catch((error: unknown) => {
			console.warn('[XmppSession] could not load how far chats were read', error);
		});
		await xmpp
			.send(xml('iq', {type: 'set', id: crypto.randomUUID()}, xml('enable', {xmlns: NS.carbons})))
			.catch(() => {});
		const result = await xmpp.iqCaller.request(xml('iq', {type: 'get'}, xml('query', {xmlns: NS.roster})));
		for (const item of result.getChild('query', NS.roster)?.getChildren('item') ?? []) {
			const jid = bare(item.attrs.jid);
			if (!jid) continue;
			this.roster.set(jid, {name: item.attrs.name ?? null, subscription: item.attrs.subscription ?? 'none'});
		}
		await xmpp.send(
			xml('presence', {}, xml('c', {xmlns: NS.caps, hash: 'sha-1', node: CAPS_NODE, ver: await capsVer()})),
		);
		await restored;
		// contacts with a pep avatar push it to us, the others are asked
		for (const jid of [this.me, ...this.roster.keys()]) this.avatars.want(jid);
		// the rooms are joined while encryption starts, as neither needs the other
		const rooms = this.rooms.start().catch((error: unknown) => {
			console.warn('[XmppSession] rooms did not start', error);
		});
		const displayed = positions.then(() => this.fetchDisplayed());
		// the archive may hold omemo messages, so the keys are ready before fluxer asks for history
		await this.startOmemo();
		await rooms;
		await displayed;
		void XmppActivity.track('joining your rooms', () => this.rooms.settled());
	}

	/** how far our other clients read each chat (xep-0490) */
	private async fetchDisplayed() {
		try {
			const result = await this.client.iqCaller.request(
				xml('iq', {type: 'get'}, xml('pubsub', {xmlns: NS.pubsub}, xml('items', {node: DISPLAYED}))),
				10_000,
			);
			this.applyDisplayed(result.getChild('pubsub', NS.pubsub)?.getChild('items')?.getChildren('item') ?? []);
		} catch (error) {
			// there is no such node before a client wrote to it
			if (!(error instanceof Error && error.name === 'StanzaError'))
				console.warn('[XmppSession] could not get how far chats were read', error);
		}
	}

	private applyDisplayed(items: Array<Element>) {
		for (const item of items) {
			const jid = item.attrs.id as string | undefined;
			const server = displayedIdOf(item);
			if (jid && server) this.readElsewhere(jid, this.positions.displayed(jid, {server}));
		}
	}

	/** another client of ours read a chat up to a message, which fluxer is told */
	private readElsewhere(jid: string, message: string | null) {
		if (!message) return;
		const mentions = this.positions.mentions(jid);
		this.emit('MESSAGE_ACK', {channel_id: channelIdOf(jid), message_id: message, mention_count: mentions});
	}

	private async publishDisplayed(jid: string, {message, server}: {message: string; server: string}) {
		const field = (name: string, value: string) => xml('field', {var: name}, xml('value', {}, value));
		const by = this.rooms.has(jid) ? jid : this.me;
		const stanzaId = xml('stanza-id', {xmlns: NS.sid, by, id: server});
		await this.client.iqCaller.request(
			xml(
				'iq',
				{type: 'set'},
				xml(
					'pubsub',
					{xmlns: NS.pubsub},
					xml('publish', {node: DISPLAYED}, xml('item', {id: jid}, xml('displayed', {xmlns: DISPLAYED}, stanzaId))),
					xml(
						'publish-options',
						{},
						xml(
							'x',
							{xmlns: NS.form, type: 'submit'},
							xml('field', {var: 'FORM_TYPE', type: 'hidden'}, xml('value', {}, `${NS.pubsub}#publish-options`)),
							field('pubsub#persist_items', 'true'),
							field('pubsub#max_items', 'max'),
							field('pubsub#send_last_published_item', 'never'),
							field('pubsub#access_model', 'whitelist'),
						),
					),
				),
			),
		);
		this.positions.published(jid, message);
	}

	private async startOmemo() {
		const xmpp = this.client;
		const omemo =
			this.omemo ??
			new Omemo(
				{
					me: () => this.me,
					request: (iq) => xmpp.iqCaller.request(iq, 15_000),
					password: () => this.account.password,
				},
				this.kv,
			);
		try {
			await XmppActivity.track('starting end-to-end encryption', () => omemo.start());
			this.omemo = omemo;
			if (!this.history) {
				this.history = new HistoryBackup(
					{
						me: () => this.me,
						request: (iq) => xmpp.iqCaller.request(iq, 30_000),
						password: () => this.account.password,
					},
					this.kv,
				);
				void this.history
					.backfill()
					.catch((error: unknown) => console.warn('[XmppSession] could not back up the history', error));
			}
		} catch (error) {
			console.warn('[XmppSession] omemo initialization failed', error);
			XmppActivity.fail(
				'end-to-end encryption did not start, so encrypted messages cant be read or sent. reload the page to try again',
			);
		}
	}

	// pictures

	/** the vcard hash a presence carried, if it said one */
	private photo(key: string, hash: string | null | undefined) {
		if (hash !== undefined) void this.avatars.announce(key, hash, 'vcard');
		else this.avatars.want(key);
	}

	/** a picture changed: whoever shows it in fluxer is updated */
	private avatarChanged(key: string) {
		if (key === this.me) this.emit('USER_UPDATE', this.privateUser());
		else if (this.rooms.has(key)) this.rooms.iconChanged(key);
		else if (key.includes('/')) this.rooms.occupantAvatarChanged(key);
		else this.emit('USER_UPDATE', this.userOf(key));
	}

	// incoming

	private handle(stanza: Element) {
		if (stanza.is('presence')) {
			if (this.rooms.handlePresence(stanza)) return;
			this.handlePresence(stanza);
			const jid = bare(stanza.attrs.from);
			if (jid === this.me || this.roster.has(jid)) this.photo(jid, photoOf(stanza));
			return;
		}
		if (!stanza.is('message')) return;
		const from = bare(stanza.attrs.from ?? this.me);

		const result = stanza.getChild('result', NS.mam);
		if (result) {
			const collector = this.collectors.get(result.attrs.queryid ?? '');
			if (collector && collector.from === from) collector.results.push(result);
			return;
		}
		// the queue can be busy for seconds, and what we send in the meantime must stay below this
		const arrived = Date.now();
		void this.enqueue(() => this.handleMessageStanza(stanza, from, arrived));
	}

	private async handleMessageStanza(stanza: Element, from: string, arrived: number) {
		const event = stanza.getChild('event', NS.pubsubEvent);
		if (event) {
			const items = event.getChild('items');
			if (items?.attrs.node === DEVICELIST_NODE) {
				const list = items.getChild('item')?.getChild('list', OMEMO_NS);
				await this.omemo?.onDeviceList(from, parseDeviceList(list));
			} else if (items?.attrs.node === AVATAR_METADATA) {
				const info = items.getChild('item')?.getChild('metadata', AVATAR_METADATA)?.getChild('info');
				await this.avatars.announce(from, info?.attrs.id ?? null, 'pep');
			} else if (items?.attrs.node === NS.bookmarks && from === this.me) {
				this.rooms.applyBookmarks(items.getChildren('item'));
				this.rooms.applyRetractions(items.getChildren('retract').map((retract) => retract.attrs.id ?? ''));
			} else if (items?.attrs.node === DISPLAYED && from === this.me) {
				this.applyDisplayed(items.getChildren('item'));
			}
			return;
		}

		// a copy of what another client of ours sent or got
		for (const direction of ['sent', 'received']) {
			const carbon = stanza.getChild(direction, NS.carbons);
			if (!carbon) continue;
			if (from !== this.me) return;
			const inner = carbon.getChild('forwarded', NS.forward)?.getChild('message');
			if (inner) await this.handleLive(inner, arrived);
			return;
		}

		if (stanza.attrs.type === 'error') return;
		if (this.handleInvite(stanza, from)) return;
		if (stanza.attrs.type === 'groupchat') {
			if (stanza.getChild('subject') && !stanza.getChild('body')) {
				this.rooms.setSubject(from, stanza.getChildText('subject') ?? '');
				return;
			}
		}
		const delay = stanza.getChild('delay', NS.delay)?.attrs.stamp;
		await this.handleLive(stanza, delay ? Date.parse(delay) : arrived);
	}

	/** an invitation to a room from a contact, which we join as the earlier client did */
	private handleInvite(stanza: Element, from: string) {
		const direct = stanza.getChild('x', NS.conference);
		const mediated = stanza.getChild('x', NS.mucUser)?.getChild('invite');
		const room = direct ? bare(direct.attrs.jid) : mediated ? from : '';
		if (!room) return false;
		const inviter = direct ? from : bare(mediated?.attrs.from);
		if (this.roster.has(inviter) && !this.rooms.has(room)) {
			void this.rooms.joinAndBookmark(room).catch((error: unknown) => {
				console.warn(`[XmppSession] could not join ${room} after an invite`, error);
			});
		}
		return true;
	}

	private async handleLive(stanza: Element, time: number, archiveId?: string) {
		const message = await this.messageOf(stanza, time, archiveId, true);
		if (message) {
			if (message.room) {
				// the room echoes what we sent, which fluxer has already
				if (this.sentToRooms.delete(message.key)) return;
			} else if (!this.knownChannels.has(message.chat)) {
				this.emit('CHANNEL_CREATE', this.channelOf(message.chat));
			}
			// it came in before a reload and READY counted it, so fluxer would count it twice
			if (message.counted) return;
			this.emit('MESSAGE_CREATE', message.wire);
			return;
		}
		// a message with no text can still say someone is typing
		if (!stanza.getChild('composing', NS.chatStates)) return;
		if (stanza.attrs.type === 'groupchat') {
			const room = this.rooms.get(bare(stanza.attrs.from));
			const nick = resourceOf(stanza.attrs.from);
			if (!room?.joined || !nick || nick === room.nick) return;
			const member = this.rooms.memberOf(room, {nick});
			this.emit('TYPING_START', {
				channel_id: channelIdOf(room.jid),
				guild_id: guildIdOf(room.jid),
				user_id: member.user.id,
				timestamp: Date.now(),
				member,
			});
			return;
		}
		const author = bare(stanza.attrs.from);
		if (author !== this.me) {
			this.emit('TYPING_START', {channel_id: channelIdOf(author), user_id: userIdOf(author), timestamp: Date.now()});
		}
	}

	/** the snowflake of a message, from the first time it was seen */
	private idOf(key: string, time: number) {
		const first = this.firstSeen.get(key) ?? time;
		this.firstSeen.set(key, first);
		return messageIdOf(key, first);
	}

	/**
	 * keeps when a live message was first seen. that is the time of this device, and the archive has
	 * the time of the server, so without this the message would get another id after a reload
	 */
	private rememberSeen(key: string) {
		void this.kv.set(`seen:${key}`, this.firstSeen.get(key)).catch((error: unknown) => {
			console.warn('[XmppSession] could not keep when a message came in', error);
		});
	}

	private async recallSeen(key: string) {
		if (this.firstSeen.has(key)) return;
		const time = await this.kv.get<number>(`seen:${key}`).catch(() => undefined);
		if (time !== undefined) this.firstSeen.set(key, time);
	}

	/** the chat a message is in and who sent it. null for one that is in no chat of ours */
	private originOf(stanza: Element) {
		const groupchat = stanza.attrs.type === 'groupchat';
		const from = groupchat ? (stanza.attrs.from ?? '') : bare(stanza.attrs.from ?? this.me);
		if (!groupchat) {
			const chat = from === this.me ? bare(stanza.attrs.to) : from;
			const author: Author = {jid: from};
			return {from, chat, room: undefined, nick: '', sender: from as string | undefined, author};
		}
		const chat = bare(from);
		const room = this.rooms.get(chat);
		const nick = resourceOf(from);
		if (!room || !nick) return null;
		// in a room the omemo keys belong to the real jid behind the nickname
		const sender =
			nick === room.nick
				? this.me
				: bare(stanza.getChild('x', NS.mucUser)?.getChild('item')?.attrs.jid) || this.rooms.realJidOf(chat, nick);
		const author: Author = {nick, jid: sender, occupant: stanza.getChild('occupant-id', OCCUPANT_ID)?.attrs.id};
		return {from, chat, room, nick, sender, author};
	}

	/** the ids of a message: the ones its sender gave it, and the one its room gave it */
	private idsOf(stanza: Element, chat: string, archiveId: string | undefined) {
		// a room archive keeps a message without the stanza-id of the room, but the id of the archive
		// result is that stanza-id. so a live message and its archived copy get the same key
		const roomId: string | undefined =
			stanza.attrs.type === 'groupchat'
				? (stanza.getChildren('stanza-id', NS.sid).find((sid) => bare(sid.attrs.by) === chat)?.attrs.id ?? archiveId)
				: undefined;
		const originId: string | undefined = stanza.getChild('origin-id', NS.sid)?.attrs.id;
		const names = [...new Set([stanza.attrs.id as string | undefined, originId])].filter((name) => name !== undefined);
		return {roomId, originId, names};
	}

	private isDeleted(result: Element) {
		const stanza = archivedMessage(result);
		const origin = stanza && this.originOf(stanza);
		if (!stanza || !origin) return false;
		const {names, roomId} = this.idsOf(stanza, origin.chat, result.attrs.id);
		return this.revisions.latest({chat: origin.chat, names, roomId, author: origin.author})?.text === null;
	}

	/** a message as it is now, with the one it answers as that is now. null when it was deleted */
	private revised<T extends {id: string; channel_id?: string}>(wire: T): T | null {
		const current = this.edited(wire) as (T & Answering) | null;
		const answered = current?.message_reference?.message_id;
		if (!current || !answered) return current;
		const known = this.revisions.message(wire.channel_id ?? '', answered);
		const target = known && this.edited(known.wire);
		// fluxer says the original was deleted for null
		if (!target) return {...current, referenced_message: null};
		const {
			reactions: _,
			referenced_message: __,
			...preview
		} = target as typeof target & {reactions?: unknown} & Answering;
		return {...current, referenced_message: preview};
	}

	/** a message with its newest edit, or null when it was deleted */
	private edited<T extends {id: string; channel_id?: string}>(wire: T): T | null {
		const revision = this.revisions.of(wire.id);
		if (!revision) return wire;
		if (revision.text === null) return null;
		setEncrypted(wire.id, revision.encrypted === true);
		// a reply that shows the answered message does without the quote of it
		const content = (wire as Answering).message_reference ? revision.text : (revision.quoted ?? revision.text);
		const edited = {
			...wire,
			content,
			attachments: [],
			edited_timestamp: new Date(revision.time).toISOString(),
		};
		const jid = jidOfChannel(wire.channel_id ?? '');
		const room = jid ? this.rooms.get(jid) : undefined;
		if (!room) return edited;
		const author = (wire as {author?: {id: string}}).author?.id;
		const forUs = author !== userIdOf(this.me) && hasName(content, [room.nick, this.me]);
		return {...edited, mentions: forUs ? [this.userOf(this.me)] : []};
	}

	/** keeps an edit or a deletion, and updates the messages it changes */
	private async revise(chat: string, name: string, revision: Revision, now: boolean) {
		for (const {wire} of await this.revisions.add(chat, name, revision, now)) {
			const current = this.revised(wire);
			if (!current) {
				this.positions.forget(chat, wire.id);
				this.emit('MESSAGE_DELETE', {id: wire.id, channel_id: wire.channel_id});
				continue;
			}
			// the reactions fluxer has are newer than the ones the message came with
			const {reactions: _, ...update} = current as typeof current & {reactions?: unknown};
			this.emit('MESSAGE_UPDATE', update);
		}
	}

	/**
	 * a chat or room message as a fluxer message, with the jid of the chat it is in. an omemo
	 * message is decrypted once and its text kept, as its key is spent after that and the archive
	 * keeps giving the ciphertext back
	 */
	private async messageOf(stanza: Element, time: number, archiveId?: string, live = false) {
		const encrypted = stanza.getChild('encrypted', OMEMO_NS);
		let body = stanza.getChildText('body');
		const reactions = stanza.getChild('reactions', REACTIONS);
		const displayed = stanza.getChild('displayed', MARKERS)?.attrs.id;
		const retraction = retractionOf(stanza);
		if (!body && !encrypted && !reactions && !displayed && !retraction) return null;
		const groupchat = stanza.attrs.type === 'groupchat';
		// only the room itself sends from its bare address, so this is a moderator deleting a message
		if (groupchat && retraction && !resourceOf(stanza.attrs.from ?? '')) {
			const jid = bare(stanza.attrs.from);
			if (retraction.moderated && this.rooms.has(jid))
				await this.revise(jid, retraction.id, {by: null, time, text: null}, !archiveId);
			return null;
		}
		const origin = this.originOf(stanza);
		if (!origin) return null;
		const {from, chat, room, nick, sender, author} = origin;
		if (!groupchat) {
			if (chat === this.me && encrypted) {
				// another device of ours made a new session with this one. what we send ourselves is not shown
				await this.omemo?.decrypt(from, encrypted).catch(() => {});
			}
			if (!chat || chat === this.me) return null;
		}

		const channel = channelIdOf(chat);
		if (displayed) {
			const reader = room ? this.rooms.userOfOccupant(room, nick, sender) : this.userOf(from);
			if (reader.id !== userIdOf(this.me)) this.receipts.displayed(channel, displayed, reader.id, time);
			else this.readElsewhere(chat, this.positions.displayed(chat, {ref: displayed}));
			if (!body && !encrypted) return null;
		}
		if (reactions?.attrs.id) {
			const user = room ? this.rooms.memberOf(room, {nick}).user : this.userOf(from);
			const names = new Set(
				reactions
					.getChildren('reaction')
					.map((child) => child.getText())
					.filter(Boolean),
			);
			this.interactions.replace(
				channel,
				reactions.attrs.id,
				user,
				names,
				time,
				live ? (event, data) => this.emit(event, data) : undefined,
			);
			return null;
		}
		const {roomId: roomStanzaId, originId, names} = this.idsOf(stanza, chat, archiveId);
		const stanzaId =
			originId ??
			roomStanzaId ??
			stanza.attrs.id ??
			stanza.getChildren('stanza-id', NS.sid)[0]?.attrs.id ??
			archiveId ??
			String(time);
		const key = `${chat}/${stanzaId}`;
		const referenceId = roomStanzaId ?? stanza.attrs.id ?? stanzaId;
		// an edit or a deletion changes another message, it is none itself
		if (retraction) {
			if (!retraction.moderated) await this.revise(chat, retraction.id, {by: author, time, text: null}, !archiveId);
			return null;
		}
		const replaced = stanza.getChild('replace', CORRECTION)?.attrs.id;
		if (replaced) {
			await this.revisions.load(chat);
			// someone who read the edit read the message
			for (const id of this.revisions.ids(chat, replaced, author)) this.receipts.remember(channel, referenceId, id);
			// the echo of an edit we sent from here, which is kept already
			if (this.sentToRooms.delete(key)) return null;
			if (encrypted) {
				body = sender ? await this.plaintextOf(key, sender, encrypted, time) : roomSenderUnknownNotice();
			}
			if (body !== null) {
				const full = withoutPings(body);
				const text = replyOf(stanza) ? withoutPings(await this.withoutQuote(stanza, body, key)) : full;
				const quoted = text === full ? undefined : full;
				const revision = {by: author, time, text, quoted, encrypted: encrypted !== undefined};
				await this.revise(chat, replaced, revision, !archiveId);
			}
			return null;
		}
		if (archiveId) await this.recallSeen(key);
		const id = this.idOf(key, time);
		if (!archiveId) this.rememberSeen(key);
		this.receipts.remember(channel, referenceId, id);
		const serverId = groupchat
			? roomStanzaId
			: (stanza.getChildren('stanza-id', NS.sid).find((sid) => sid.attrs.by === this.me)?.attrs.id ?? archiveId);
		this.readElsewhere(chat, this.positions.identify(chat, id, {server: serverId, ref: referenceId}));
		if (live && this.delivered.has(id)) {
			// The room assigns its stable ID only when it echoes our outgoing message.
			if (room && roomStanzaId && nick === room.nick) {
				this.interactions.roomEcho(id, roomStanzaId);
				this.revisions.echoed(id, roomStanzaId, author.occupant);
				this.answerable(chat, [roomStanzaId], id);
			}
			this.sentToRooms.delete(key);
			return null;
		}
		setEncrypted(id, encrypted !== undefined);
		if (encrypted) {
			// before the stanza-id of the room came first, an archived room message was kept by its own id
			const legacyKey = roomStanzaId && stanza.attrs.id ? `${chat}/${stanza.attrs.id}` : undefined;
			body = sender ? await this.plaintextOf(key, sender, encrypted, time, legacyKey) : roomSenderUnknownNotice();
			if (live && sender && body !== null) await this.checkTrust(origin, sender, encrypted, time);
			// a key transport message, which only sets up the session
			if (body === null) return null;
		}
		// a reply shows the message it answers and leaves out the quote of it, or keeps the quote
		const reply = replyOf(stanza);
		const answered = reply ? this.replies.find(chat, reply.id) : undefined;
		const unquoted = reply ? await this.withoutQuote(stanza, body ?? '', key) : (body ?? '');
		// a message that is only a file link shows the file
		let content = withoutPings(answered ? unquoted : (body ?? ''));
		const extra: Record<string, unknown> = {
			reactions: this.interactions.summary(channel, referenceId, userIdOf(this.me)),
			...(answered ? replyFields(channel, answered) : {}),
		};
		if (reply) {
			const quote = body?.endsWith(unquoted) ? body.slice(0, body.length - unquoted.length) : '';
			this.replyHeads.set(id, {id: reply.id, to: reply.to ?? chat, quote});
			if (!answered) this.replies.wait(chat, reply.id, {channel, reply: id, text: withoutPings(unquoted)});
		}
		const link = mediaUrlOf(stanza, content);
		if (link) {
			try {
				extra.attachments = [await this.media.attachment(link, id)];
				content = '';
			} catch (error) {
				if (link.startsWith('aesgcm://')) {
					content = fileFailedNotice(error);
				}
			}
		}
		await this.revisions.load(chat);
		if (room) {
			const member = this.rooms.memberOf(room, {nick});
			const answersUs = answered
				? this.revisions.message(channel, answered)?.wire.author.id === userIdOf(this.me)
				: reply?.to === `${room.jid}/${room.nick}`;
			const forUs = member.user.id !== userIdOf(this.me) && (answersUs || hasName(content, [room.nick, this.me]));
			const wire = this.wireMessage(id, channelIdOf(chat), member.user, content, time, {
				...extra,
				guild_id: guildIdOf(chat),
				member,
				mentions: forUs ? [this.userOf(this.me)] : [],
			});
			this.receipts.setAudience(id, this.audience(chat, room, wire.author.id));
			this.interactions.remember(wire, referenceId);
			this.revisions.remember({chat, names, roomId: roomStanzaId, author, wire});
			// only the stanza-id of the room names a room message in a reply
			this.answerable(chat, roomStanzaId ? [roomStanzaId] : [], id);
			const current = this.revised(wire);
			const counted =
				current !== null &&
				this.positions.seen(chat, id, {own: member.user.id === userIdOf(this.me), mention: live && forUs});
			return current && {chat, key, room, wire: current, counted};
		}
		const wire = this.wireMessage(id, channel, this.userOf(from === this.me ? this.me : chat), content, time, extra);
		this.receipts.setAudience(id, this.audience(chat, room, wire.author.id));
		this.interactions.remember(wire, referenceId);
		this.revisions.remember({chat, names, author, wire});
		this.answerable(
			chat,
			[originId, stanza.attrs.id].filter((name) => name !== undefined),
			id,
		);
		const current = this.revised(wire);
		const counted = current !== null && this.positions.seen(chat, id, {own: from === this.me, mention: live});
		return current && {chat, key, room, wire: current, counted};
	}

	/**
	 * the body of a reply without the quote of the answered message. a body that could not be
	 * decrypted is a notice of ours, which the positions of the sender say nothing about
	 */
	private async withoutQuote(stanza: Element, body: string, key: string) {
		if (stanza.getChild('encrypted', OMEMO_NS) && (await this.cachedPlaintext([key])) === undefined) return body;
		return withoutFallback(stanza, body);
	}

	/** a message replies can name. the ones that showed their quote until now show it instead */
	private answerable(chat: string, names: Array<string>, message: string) {
		for (const {channel, reply, text} of this.replies.add(chat, names, message)) {
			const wire = this.revisions.message(channel, reply)?.wire;
			if (!wire) continue;
			Object.assign(wire, replyFields(channel, message), {content: text});
			const current = this.revised(wire);
			if (!current) continue;
			const {reactions: _, ...update} = current as typeof current & {reactions?: unknown};
			this.emit('MESSAGE_UPDATE', update);
		}
	}

	private async plaintextOf(key: string, from: string, encrypted: Element, time: number, legacyKey?: string) {
		const cached = () => this.cachedPlaintext(legacyKey ? [key, legacyKey] : [key]);
		const known = await cached();
		if (known !== undefined) return known;
		if (!this.omemo) return omemoNotRunningNotice();
		try {
			const text = await this.omemo.decrypt(from, encrypted);
			if (text !== null) await this.rememberPlaintext(key, text, time);
			return text;
		} catch (error) {
			// a key transport (an omemo message with no payload) only moves the session on. it is not
			// cached, so when the archive gives it again after it was used, its key is spent. hide it
			if (!encrypted.getChildText('payload')) return null;
			// another browser of ours may have decrypted it, for example one that existed when it was sent
			if (this.history) {
				await this.history.refresh();
				const shared = await cached();
				if (shared !== undefined) return shared;
			}
			return decryptFailedNotice(error, from === this.me);
		}
	}

	/** a new message without a key for this browser: gets the app of the sender to encrypt for us too */
	private async checkTrust(
		{chat, room, nick}: {chat: string; room: Room | undefined; nick: string},
		sender: string,
		encrypted: Element,
		time: number,
	) {
		if (sender === this.me || !this.omemo) return;
		if (this.omemo.isForUs(encrypted)) {
			this.trust.readable(sender);
			return;
		}
		// a stranger learns nothing about us, and a room without encryption has nobody to ask
		if (room ? !room.secret : !this.roster.has(chat)) return;
		await this.trust.missed(chat, sender, nick, time).catch((error: unknown) => {
			console.warn('[XmppSession] could not see to the trust of', sender, error);
		});
	}

	/**
	 * asks the people in a chat whose messages we cant read to trust our key. this goes out unencrypted,
	 * as they may not be able to read us either, and it says nothing secret: a fingerprint is public
	 */
	private async askForTrust(channel: string, blocked: (id: string) => boolean) {
		const {jid} = this.chatOf(channel);
		await this.trust.ask(
			jid,
			(person) => blocked(userIdOf(person)),
			async (text) => {
				const {room} = await this.openChat(channel);
				await this.send(jid, room, text, {recipients: null});
			},
		);
	}

	private async cachedPlaintext(keys: Array<string>) {
		for (const key of keys) {
			// oxlint-disable-next-line no-await-in-loop -- the second key is only read when the first is missing
			const known = await this.kv.get<string>(`plain:${key}`).catch((error: unknown) => {
				console.warn('[XmppSession] could not read cached plaintext', error);
				return undefined;
			});
			if (known !== undefined) return known;
		}
		return undefined;
	}

	/** keeps the text of an encrypted message, here and in the history backup of the account */
	private async rememberPlaintext(key: string, text: string, time: number) {
		await this.kv.set(`plain:${key}`, text).catch((error: unknown) => {
			console.warn('[XmppSession] could not cache plaintext', error);
		});
		await this.history?.record(key, text, time).catch((error: unknown) => {
			console.warn('[XmppSession] could not add to the history backup', error);
		});
	}

	private wireMessage(
		id: string,
		channelId: string,
		author: UserWire,
		content: string,
		time: number,
		extra: Record<string, unknown> = {},
	) {
		return {
			id,
			channel_id: channelId,
			author,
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
			...extra,
		};
	}

	private handlePresence(stanza: Element) {
		const from = stanza.attrs.from ?? '';
		const jid = bare(from);
		if (!jid || jid === this.me || !this.roster.has(jid)) return;
		const type = stanza.attrs.type;
		if (type && type !== 'unavailable') return;
		const resource = resourceOf(from);
		const statuses = this.resources.get(jid) ?? new Map<string, Status>();
		if (type === 'unavailable') {
			statuses.delete(resource);
		} else {
			statuses.set(resource, statusOfShow(stanza.getChildText('show')));
		}
		this.resources.set(jid, statuses);
		this.emit('PRESENCE_UPDATE', {user: {id: userIdOf(jid)}, status: this.statusOf(jid)});
	}

	// requests of the fluxer client

	/**
	 * a page of the history of a chat or room, newest first, like GET /channels/:id/messages. a
	 * snowflake holds the time it was made, so before, after and around become time windows of the
	 * archive, cut to the exact message at their edge. a page that runs up to the present also has
	 * the live messages since the archive gave its answer, as fluxer drops what a page does not
	 * have. `onMessage` gets the messages of such a page one by one, oldest first, once each is ready
	 */
	async listMessages(
		channelId: string,
		page: {before: string | null; after: string | null; around: string | null; limit: number},
		onMessage?: (message: {id: string}) => void,
	) {
		const messages = await this.pageOf(channelId, page, onMessage);
		// an edit or a deletion can come after the message it changes, while the page was in the making
		return messages.flatMap((message) => this.revised(message) ?? []);
	}

	private async pageOf(
		channelId: string,
		page: {before: string | null; after: string | null; around: string | null; limit: number},
		onMessage?: (message: {id: string}) => void,
	): Promise<Array<{id: string}>> {
		const jid = jidOfChannel(channelId);
		if (!jid) return [];
		const room = this.rooms.has(jid);
		// what the room misses is fetched from here on. a page of the newest messages starts over,
		// an older page must not skip over a hole that is not fetched yet
		if (room && ((!page.before && !page.after && !page.around) || !this.openedRooms.has(jid))) {
			// the time first, so a sync that runs now does not start from an old one
			await this.kv.set(`archive-sync:${jid}`, Date.now());
			this.openedRooms.add(jid);
		}
		// reading it needs who is in the room and whether it is private
		if (room) await this.rooms.whenJoined(jid);
		const limit = Math.min(Math.max(page.limit, 1), 100);
		const timeOf = (id: string) => snowflakeToDate(BigInt(id)).toISOString();
		const newer = (a: {id: string}, b: string) => BigInt(a.id) > BigInt(b);
		if (page.around) {
			const half = Math.ceil(limit / 2);
			const [older, later] = await Promise.all([
				this.queryArchive(jid, room, {end: timeOf(page.around), last: true, max: half + 1}),
				this.queryArchive(jid, room, {start: timeOf(page.around), last: false, max: half}),
			]);
			const byId = new Map([...older, ...later].map((message) => [message.id, message]));
			return [...byId.values()].toSorted((a, b) => (newer(a, b.id) ? -1 : 1));
		}
		if (page.before) {
			const before = page.before;
			// the id of a live message has the time of this device, and the archive has it a bit later
			const end = new Date(snowflakeToDate(BigInt(before)).getTime() + CLOCK_SLACK_MS).toISOString();
			for (let max = limit + 10; ; max *= 2) {
				// oxlint-disable-next-line no-await-in-loop -- only goes on when the slack held most of the page
				const found = await this.queryArchive(jid, room, {end, last: true, max});
				const older = found.filter((message) => newer({id: before}, message.id));
				if (older.length >= limit || found.length < max) return older.slice(-limit).reverse();
			}
		}
		const open = {channelId, live: [] as Array<{id: string}>};
		this.openPages.add(open);
		try {
			const after = page.after;
			if (!after) {
				const latest = await this.queryArchive(jid, room, {last: true, max: limit}, onMessage);
				const [oldest] = latest;
				const live = open.live.filter(({id}) => !oldest || latest.length < limit || sentAt(id) >= sentAt(oldest.id));
				return withLive(latest, live).slice(-limit).reverse();
			}
			let shown = 0;
			const found = await this.queryArchive(
				jid,
				room,
				{start: timeOf(after), last: false, max: limit + 1},
				(message) => {
					if (newer(message, after) && shown++ < limit) onMessage?.(message);
				},
			);
			const later = found.filter((message) => newer(message, after));
			// a full page ends before the present
			if (later.length >= limit) return later.slice(0, limit).reverse();
			const live = open.live.filter((message) => newer(message, after));
			return withLive(later, live).slice(0, limit).reverse();
		} finally {
			this.openPages.delete(open);
		}
	}

	/**
	 * messages of an archive, oldest first: the first or the last `max` messages of a time window.
	 * a room keeps its own archive, our archive keeps our direct messages. the archive also keeps
	 * receipts, markers and omemo key transports, which are no message to fluxer, and fluxer takes
	 * a page shorter than it asked for as the start of the chat. so the archive is paged through
	 * until there are `max` messages or nothing older (or newer) is left. the slow part is turning
	 * them into messages (decrypting them and their files), so `onMessage` gets each one after that
	 */
	private async queryArchive(
		jid: string,
		room: boolean,
		window: {start?: string; end?: string; last: boolean; max: number},
		onMessage?: (message: {id: string}) => void,
	) {
		const results: Array<Element> = [];
		const messages = () => results.filter((result) => isShownInArchive(result) && !this.isDeleted(result));
		let cursor: string | null = null;
		await this.revisions.load(jid);
		for (let page = 0; page < ARCHIVE_PAGES; page++) {
			// oxlint-disable-next-line no-await-in-loop -- each page goes on from where the last one ended
			const found = await this.queryArchivePage(jid, room, window, cursor);
			for (const result of found.results) {
				const forwarded = result.getChild('forwarded', NS.forward);
				const inner = forwarded?.getChild('message');
				const stamp = forwarded?.getChild('delay', NS.delay)?.attrs.stamp;
				if (inner && stamp && inner.getChild('displayed', MARKERS) && !isShownInArchive(result))
					await this.messageOf(inner, Date.parse(stamp), result.attrs.id);
				else if (inner?.getChild('reactions', REACTIONS)?.attrs.id && stamp)
					await this.messageOf(inner, Date.parse(stamp), result.attrs.id);
				// deletions first, so a page is not filled with messages that are gone
				else if (inner && stamp && retractionOf(inner)) await this.messageOf(inner, Date.parse(stamp), result.attrs.id);
			}
			const kept = found.results.filter((result) => isShownInArchive(result) || isEditInArchive(result));
			if (window.last) results.unshift(...kept);
			else results.push(...kept);
			if (messages().length >= window.max || found.complete || found.results.length === 0) break;
			cursor = window.last ? found.first : found.last;
			if (!cursor) break;
		}
		const shown = messages();
		const wanted = new Set(window.last ? shown.slice(-window.max) : shown.slice(0, window.max));
		// in the queue, so an archived message and its live copy are never decrypted at once
		return this.enqueue(async () => {
			const out = [];
			for (const result of results) {
				// edits are read in order with the messages, also for the ones of the page before this one. and
				// the deleted messages, so a reply to one says so and does not show its quote
				if (!wanted.has(result) && !isEditInArchive(result) && !this.isDeleted(result)) continue;
				const forwarded = result.getChild('forwarded', NS.forward);
				const inner = forwarded?.getChild('message');
				const stamp = forwarded?.getChild('delay', NS.delay)?.attrs.stamp;
				if (!inner || !stamp) continue;
				// oxlint-disable-next-line no-await-in-loop -- in order, for the omemo ratchets
				const message = await this.messageOf(inner, Date.parse(stamp), result.attrs.id);
				if (!message) continue;
				out.push(message.wire);
				onMessage?.(message.wire);
			}
			return out;
		});
	}

	/**
	 * one page of an archive query, oldest first, with where it starts and ends in the archive.
	 * `cursor` goes on before (or after) a page an earlier query gave
	 */
	private async queryArchivePage(
		jid: string,
		room: boolean,
		window: {start?: string; end?: string; last: boolean; max: number},
		cursor: string | null,
	) {
		const queryid = crypto.randomUUID();
		const collector = {from: room ? jid : this.me, results: [] as Array<Element>};
		this.collectors.set(queryid, collector);
		const field = (name: string, value: string) => xml('field', {var: name}, xml('value', {}, value));
		let fin: Element | undefined;
		try {
			const response = await this.client.iqCaller.request(
				xml(
					'iq',
					{type: 'set', ...(room ? {to: jid} : {})},
					xml(
						'query',
						{xmlns: NS.mam, queryid},
						xml(
							'x',
							{xmlns: NS.form, type: 'submit'},
							xml('field', {var: 'FORM_TYPE', type: 'hidden'}, xml('value', {}, NS.mam)),
							room || !jid ? null : field('with', jid),
							window.start ? field('start', window.start) : null,
							window.end ? field('end', window.end) : null,
						),
						xml(
							'set',
							{xmlns: NS.rsm},
							xml('max', {}, String(window.max)),
							window.last
								? cursor
									? xml('before', {}, cursor)
									: xml('before')
								: cursor
									? xml('after', {}, cursor)
									: null,
						),
					),
				),
				30_000,
			);
			fin = response.getChild('fin', NS.mam);
		} finally {
			this.collectors.delete(queryid);
		}
		const set = fin?.getChild('set', NS.rsm);
		return {
			results: collector.results,
			complete: fin?.attrs.complete === 'true',
			first: set?.getChildText('first') || collector.results[0]?.attrs.id || null,
			last: set?.getChildText('last') || collector.results.at(-1)?.attrs.id || null,
		};
	}

	/** who a message to a chat is encrypted for, or null when it goes out as it is */
	private async recipientsOf(jid: string, room: Room | undefined) {
		if (!this.omemo) return null;
		// encrypted whenever they have an omemo device, as conversations does, and in private rooms
		if (room) return room.secret ? await this.rooms.members(jid) : null;
		return (await this.omemo.supports(jid)) ? [jid] : null;
	}

	private chatOf(channelId: string) {
		const jid = jidOfChannel(channelId);
		if (!jid) throw new Error(`no chat for channel ${channelId}`);
		return {jid, room: this.rooms.get(jid)};
	}

	/** the chat of a channel, once we can say something in it */
	private async openChat(channelId: string) {
		const {jid} = this.chatOf(channelId);
		await this.checkConnection();
		await this.rooms.whenJoined(jid);
		return this.chatOf(channelId);
	}

	readonly interactions = new Interactions();
	readonly receipts = new ReadReceipts();
	private audience(jid: string, room: Room | undefined, author: string, recipients?: string[] | null) {
		if (!room) return [userIdOf(jid)];
		const occupants = [...room.occupants.values()].map(({nick, jid}) => this.rooms.userOfOccupant(room, nick, jid).id);
		return [...occupants, ...(recipients ?? []).map(userIdOf)].filter(
			(id) => id !== author && id !== userIdOf(this.me),
		);
	}
	private sentMarkers = new Map<string, string>();

	/** fluxer read a chat up to a message, or with `manual` marked it as unread from there on */
	async acknowledge(channel: string, message: string, manual: boolean, blocked: (id: string) => boolean) {
		const jid = jidOfChannel(channel);
		if (!jid) return;
		const news = this.positions.read(jid, message, manual);
		void this.positions.save();
		if (manual) return;
		// only now, as writing in a chat marks it as read. it also keeps our other browsers from asking too
		void this.askForTrust(channel, blocked).catch((error: unknown) => {
			console.warn('[XmppSession] could not ask to trust our key', error);
		});
		if (news) {
			void this.publishDisplayed(jid, news).catch((error: unknown) => {
				console.warn('[XmppSession] could not share how far a chat was read', error);
			});
		}
		await this.markDisplayed(channel, message, blocked);
	}

	private async markDisplayed(channel: string, message: string, blocked: (id: string) => boolean) {
		const target = this.interactions.find(channel, message);
		if (!target || target.wire.author.id === userIdOf(this.me) || blocked(target.wire.author.id)) return;
		const {jid, room} = this.chatOf(channel);
		if (room && !room.joined) return;
		const previous = this.sentMarkers.get(channel);
		if (previous && BigInt(previous) >= BigInt(message)) return;
		this.sentMarkers.set(channel, message);
		try {
			await this.client.send(
				xml(
					'message',
					{to: jid, type: room ? 'groupchat' : 'chat', id: crypto.randomUUID()},
					xml('displayed', {xmlns: MARKERS, id: target.id}),
					xml('store', {xmlns: NS.hints}),
				),
			);
		} catch (error) {
			if (this.sentMarkers.get(channel) === message) this.sentMarkers.delete(channel);
			throw error;
		}
	}

	async react(channel: string, message: string, name: string, add: boolean) {
		const {jid, room} = await this.openChat(channel);
		return this.enqueue(async () => {
			const {id} = this.interactions.target(channel, message);
			const user = this.userOf(this.me);
			const names = this.interactions.names(channel, id, user.id);
			if (add) names.add(name);
			else names.delete(name);
			await this.client.send(
				xml(
					'message',
					{to: jid, type: room ? 'groupchat' : 'chat', id: crypto.randomUUID()},
					xml('reactions', {xmlns: REACTIONS, id}, ...[...names].map((value) => xml('reaction', {}, value))),
					xml('store', {xmlns: NS.hints}),
				),
			);
			this.interactions.replace(channel, id, user, names, Date.now(), (event, data) => this.emit(event, data));
		});
	}

	async sendMessage(channelId: string, content: string, nonce?: string, answered?: string) {
		const {jid, room} = await this.openChat(channelId);
		const recipients = await this.recipientsOf(jid, room);
		const reply = answered ? this.replyTo(jid, room, answered, recipients) : undefined;
		return this.send(jid, room, content, {recipients, nonce, reply});
	}

	/** how to send a reply to a message that fluxer has */
	private replyTo(jid: string, room: Room | undefined, messageId: string, recipients: Array<string> | null) {
		const known = this.revisions.message(channelIdOf(jid), messageId);
		const current = known && this.edited(known.wire);
		if (!known || !current) throw new Error('the message you reply to is not here anymore');
		const {attachments = []} = current as typeof current & {attachments?: Array<{filename: string}>};
		const content = current.content || attachments.map((file) => file.filename).join(', ');
		// the quote of an encrypted message must not go out unencrypted
		const quotable = (this.omemo !== null && recipients !== null) || !isEncrypted(messageId);
		const author = room ? known.author.nick : undefined;
		const quote = quotable ? (formatMessageQuote(content, {author}) ?? '') : '';
		const to = room ? `${jid}/${known.author.nick}` : (known.author.jid ?? jid);
		return {message: messageId, id: this.replies.nameOf(messageId), to, quote};
	}

	/**
	 * files, each as a message that is only its link as every xmpp client sends them, then the
	 * text. fluxer shows its pending message where the first file lands, so they go in that order
	 */
	async sendFiles(channelId: string, files: Array<File>, content: string, nonce?: string, answered?: string) {
		const {jid, room} = await this.openChat(channelId);
		const recipients = await this.recipientsOf(jid, room);
		const reply = answered ? this.replyTo(jid, room, answered, recipients) : undefined;
		let first = null;
		for (const file of files) {
			const stanzaId = crypto.randomUUID();
			// oxlint-disable-next-line no-await-in-loop -- in the order they were picked
			const upload = await this.media.upload(file, recipients !== null, this.idOf(`${jid}/${stanzaId}`, Date.now()));
			// oxlint-disable-next-line no-await-in-loop
			const message = await this.send(jid, room, upload.url, {
				recipients,
				stanzaId,
				oob: upload.oob,
				shown: {content: '', attachments: [upload.attachment]},
				nonce: first ? undefined : nonce,
				// the text is the reply. with only files it is the first one, whose body stays just the link
				reply: reply && !first && !content.trim() ? {...reply, quote: ''} : undefined,
			});
			first ??= message;
		}
		if (content.trim()) {
			const text = await this.send(jid, room, content, {recipients, nonce: first ? undefined : nonce, reply});
			first ??= text;
		}
		return first;
	}

	/** the parts of a message that says this text, encrypted when it has recipients */
	private async textChildren(
		key: string,
		stanzaId: string,
		body: string,
		recipients: Array<string> | null,
		time: number,
		reply?: ReplyHead,
	) {
		const children = [
			xml('markable', {xmlns: MARKERS}),
			xml('origin-id', {xmlns: NS.sid, id: stanzaId}),
			xml('active', {xmlns: NS.chatStates}),
		];
		if (reply?.id) children.push(xml('reply', {xmlns: REPLY, id: reply.id, to: reply.to}));
		if (reply?.quote) {
			const end = String(Array.from(reply.quote).length);
			children.push(xml('fallback', {xmlns: FALLBACK, for: REPLY}, xml('body', {start: '0', end})));
		}
		if (this.omemo && recipients) {
			children.push(
				await this.omemo.encrypt(recipients, body),
				xml('encryption', {xmlns: NS.eme, namespace: OMEMO_NS, name: 'OMEMO'}),
				xml('store', {xmlns: NS.hints}),
				xml('body', {}, OMEMO_FALLBACK),
			);
			// our own copy is not encrypted for this device, so its text is kept for the archive
			await this.rememberPlaintext(key, body, time);
		} else {
			children.push(xml('body', {}, body));
		}
		return children;
	}

	/** a message of ours that fluxer has, to edit or delete it */
	private ownMessage(channelId: string, messageId: string) {
		const known = this.revisions.message(channelId, messageId);
		if (!known || known.wire.author.id !== userIdOf(this.me)) throw new Error('Message unavailable in this chat');
		return known;
	}

	/** xep-0308: the whole new message again, naming the one it replaces */
	async editMessage(channelId: string, messageId: string, content: string) {
		const {jid, room} = await this.openChat(channelId);
		const known = this.ownMessage(channelId, messageId);
		const current = this.revised(known.wire);
		const [name] = known.names;
		if (!current || !name) throw new Error('this message cant be edited');
		if (current.content === content) return current;
		const recipients = await this.recipientsOf(jid, room);
		const encrypted = this.omemo !== null && recipients !== null;
		if (!encrypted && isEncrypted(messageId))
			throw new Error('this message is encrypted and the edit cant be, so it was not sent');
		const stanzaId = crypto.randomUUID();
		const key = `${jid}/${stanzaId}`;
		const time = Date.now();
		// an edited reply is still a reply, to clients with replies and without. what fluxer has is
		// without the quote when it shows the answered message, and with it when it does not
		const head = this.replyHeads.get(messageId);
		const referenced = (known.wire as Answering).message_reference !== undefined;
		const body = head && referenced ? head.quote + content : content;
		const quote = head && body.startsWith(head.quote) ? head.quote : '';
		const reply = head && {...head, quote};
		const children = await this.textChildren(key, stanzaId, body, recipients, time, reply);
		children.push(xml('replace', {xmlns: CORRECTION, id: name}));
		if (room) this.sentToRooms.add(key);
		await this.client.send(xml('message', {to: jid, type: room ? 'groupchat' : 'chat', id: stanzaId}, ...children));
		// someone who reads the edit read the message
		this.receipts.remember(channelId, stanzaId, messageId);
		const quoted = quote ? body : undefined;
		const revision = {by: known.author, time, text: body.slice(quote.length), quoted, encrypted};
		await this.revise(jid, name, revision, true);
		return this.revised(known.wire);
	}

	/** xep-0424: asks everyone to take a message of ours back. the archive of the server may keep it */
	async deleteMessage(channelId: string, messageId: string) {
		const {jid, room} = await this.openChat(channelId);
		const known = this.ownMessage(channelId, messageId);
		// a room is told its own id of the message, a contact the one we gave it
		const name = (room ? known.roomId : undefined) ?? known.names[0];
		if (!name) throw new Error('this message has no id, so it cant be deleted');
		const stanzaId = crypto.randomUUID();
		await this.client.send(
			xml(
				'message',
				{to: jid, type: room ? 'groupchat' : 'chat', id: stanzaId},
				xml('retract', {xmlns: RETRACTION, id: name}),
				xml('origin-id', {xmlns: NS.sid, id: stanzaId}),
				xml('fallback', {xmlns: FALLBACK, for: RETRACTION}),
				xml('body', {}, DELETED_FALLBACK),
				xml('store', {xmlns: NS.hints}),
			),
		);
		await this.revise(jid, name, {by: known.author, time: Date.now(), text: null}, true);
	}

	private async send(
		jid: string,
		room: Room | undefined,
		body: string,
		options: {
			recipients: Array<string> | null;
			nonce?: string | undefined;
			stanzaId?: string;
			oob?: string | null;
			/** what fluxer shows, when it is not the body */
			shown?: {content: string; attachments: Array<unknown>};
			reply?: (ReplyHead & {message: string}) | undefined;
		},
	) {
		const stanzaId = options.stanzaId ?? crypto.randomUUID();
		const key = `${jid}/${stanzaId}`;
		const time = Date.now();
		const {reply} = options;
		const sent = (reply?.quote ?? '') + body;
		const children = await this.textChildren(key, stanzaId, sent, options.recipients, time, reply);
		// the link of a file, said again so clients know to show it
		if (options.oob && !(this.omemo && options.recipients))
			children.push(xml('x', {xmlns: NS.oob}, xml('url', {}, options.oob)));
		// before it goes out, as nothing may come between sending it and showing it
		await this.revisions.load(jid);
		if (room) this.sentToRooms.add(key);
		await this.client.send(xml('message', {to: jid, type: room ? 'groupchat' : 'chat', id: stanzaId}, ...children));
		const id = this.idOf(key, time);
		this.rememberSeen(key);
		setEncrypted(id, this.omemo !== null && options.recipients !== null);
		this.receipts.remember(channelIdOf(jid), stanzaId, id);
		this.receipts.setAudience(id, this.audience(jid, room, userIdOf(this.me), options.recipients));
		// a room that gives no stanza-ids has no replies, so the quote is all there is to show
		const content = options.shown?.content ?? (reply && !reply.id ? sent : body);
		const channelId = channelIdOf(jid);
		if (reply) this.replyHeads.set(id, reply);
		this.positions.identify(jid, id, {ref: stanzaId});
		this.positions.seen(jid, id, {own: true, mention: false});
		const own: Author = room ? {nick: room.nick, jid: this.me} : {jid: this.me};
		const extra: Record<string, unknown> = {
			...(options.nonce ? {nonce: options.nonce} : {}),
			...(options.shown ? {attachments: options.shown.attachments} : {}),
			...(reply?.id ? replyFields(channelId, reply.message) : {}),
		};
		if (room) {
			const member = this.rooms.memberOf(room, {nick: room.nick});
			const message = this.wireMessage(id, channelId, member.user, content, time, {
				...extra,
				guild_id: guildIdOf(jid),
				member,
			});
			this.interactions.remember(message, stanzaId);
			this.revisions.remember({chat: jid, names: [stanzaId], author: own, wire: message});
			const current = this.revised(message) ?? message;
			this.emit('MESSAGE_CREATE', current);
			return current;
		}
		const message = this.wireMessage(id, channelId, this.userOf(this.me), content, time, extra);
		this.interactions.remember(message, stanzaId);
		this.revisions.remember({chat: jid, names: [stanzaId], author: own, wire: message});
		this.answerable(jid, [stanzaId], id);
		const current = this.revised(message) ?? message;
		this.emit('MESSAGE_CREATE', current);
		return current;
	}

	/** fluxer posts typing every few seconds while you type, xmpp needs composing once per burst */
	async sendTyping(channelId: string) {
		const jid = jidOfChannel(channelId);
		if (!jid || this.rooms.get(jid)?.joined === false) return;
		await this.client.send(
			xml(
				'message',
				{to: jid, type: this.rooms.has(jid) ? 'groupchat' : 'chat'},
				xml('composing', {xmlns: NS.chatStates}),
				xml('no-store', {xmlns: NS.hints}),
			),
		);
	}
}

/** the messages of a page with the live ones it does not have yet, oldest first */
function withLive(page: Array<{id: string}>, live: Array<{id: string}>) {
	const known = new Set(page.map((message) => message.id));
	return mergeBySentTime(
		page,
		live.filter((message) => !known.has(message.id)),
	);
}

export const serverOf = domainOf;
