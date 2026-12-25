// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: group chats (xep-0045) as fluxer communities. each joined room is a community with one
 * text channel, its occupants are the members, and which rooms to join comes from the bookmarks of
 * the account (xep-0402), as in the earlier client. a private room (members only, real jids visible) is
 * encrypted with omemo for its members. ported from the rooms part of session.ts of the earlier client
 */

import {photoOf} from '@app/xmpp/Avatars';
import {channelIdOf, guildIdOf, jidOfUser, userIdOf} from '@app/xmpp/Ids';
import {bare, domainOf, localOf, resourceOf, type Status, statusOfShow} from '@app/xmpp/Jid';
import type {Kv} from '@app/xmpp/Kv';
import {ChannelTypes, Permissions} from '@fluxer/constants/src/ChannelConstants';
import {GuildSplashCardAlignment} from '@fluxer/constants/src/GuildConstants';
import {MEMBER_LIST_RANGE_MAX_SPAN} from '@fluxer/constants/src/GatewayConstants';
import {xml} from '@xmpp/client';
import type {Client} from '@xmpp/client';
import type {Element} from '@xmpp/xml';

const NS = {
	muc: 'http://jabber.org/protocol/muc',
	mucUser: 'http://jabber.org/protocol/muc#user',
	mucOwner: 'http://jabber.org/protocol/muc#owner',
	mucAdmin: 'http://jabber.org/protocol/muc#admin',
	bookmarks: 'urn:xmpp:bookmarks:1',
	pubsub: 'http://jabber.org/protocol/pubsub',
	discoInfo: 'http://jabber.org/protocol/disco#info',
	discoItems: 'http://jabber.org/protocol/disco#items',
	form: 'jabber:x:data',
};

/** what a member of a room can do. fluxer hides what is not in here: invites, polls, voice, nicknames, … */
const ROOM_PERMISSIONS =
	Permissions.VIEW_CHANNEL |
	Permissions.VIEW_CHANNEL_MEMBERS |
	Permissions.READ_MESSAGE_HISTORY |
	Permissions.SEND_MESSAGES |
	Permissions.EMBED_LINKS |
	Permissions.ATTACH_FILES |
	Permissions.ADD_REACTIONS |
	Permissions.USE_EXTERNAL_EMOJIS;

/** how long we show that rooms are being joined, the slow ones go on after it */
const START_WAIT = 5000;
const JOIN_TIMEOUT = 15_000;

export interface UserWire {
	id: string;
	username: string;
	global_name: string;
	[field: string]: unknown;
}

export interface RoomHost {
	readonly me: string;
	readonly kv: Kv;
	client(): Client;
	emit(event: string, data: unknown): void;
	/** the fluxer user of a real jid, named as in the roster */
	userOf(jid: string): UserWire;
	/** whether a jid is in the roster, whose presence then comes from there */
	isContact(jid: string): boolean;
	/** the hash of the picture of a jid, room or `room/nick` */
	avatarOf(key: string): string | null;
	/** the newest message seen in a room, which fluxer marks it unread by */
	lastMessageOf: (jid: string) => string | null;
	/** the picture hash a presence carried (undefined when it said none), or a picture to fetch */
	photo(key: string, hash: string | null | undefined): void;
}

interface Occupant {
	nick: string;
	role: string;
	affiliation: string;
	jid?: string;
	status: Status;
}

export interface Room {
	jid: string;
	nick: string;
	name: string | null;
	subject: string | null;
	occupants: Map<string, Occupant>;
	joined: boolean;
	/** members only with real jids visible, the rooms omemo can be used in */
	secret: boolean;
	/** a room of ours, which stays in the list also when it does not let us in */
	bookmarked: boolean;
	joinedAt: string;
}

interface Waiter {
	resolve: () => void;
	reject: (error: Error) => void;
}

function field(name: string, value: string) {
	return xml('field', {var: name}, xml('value', {}, value));
}

function errorText(error: Element | undefined) {
	const condition = error?.children.find((child): child is Element => typeof child !== 'string' && child.name !== 'text');
	return error?.getChildText('text') ?? condition?.name.replaceAll('-', ' ') ?? 'the room said no';
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string) {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(message)), ms);
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error: unknown) => {
				clearTimeout(timer);
				reject(error);
			},
		);
	});
}

export class Rooms {
	private readonly rooms = new Map<string, Room>();
	private readonly waiters = new Map<string, Waiter>();
	private readonly joining = new Map<string, Promise<Room>>();
	/** the names of rooms we are making, set when the room says it is new */
	private readonly creating = new Map<string, string>();
	/** the real jids behind nicknames, kept to name the authors of archived messages */
	private readonly jids = new Map<string, Map<string, string>>();
	/** the names rooms gave themselves, for the bookmarks that have none, kept so they do not change later */
	private readonly titles = new Map<string, string>();
	/** the member list ranges fluxer has open, by community */
	private readonly lists = new Map<string, Array<[number, number]>>();
	/** whether fluxer has had READY, after which a room we get into is a GUILD_CREATE */
	private announced = false;

	constructor(private readonly host: RoomHost) {}

	get(jid: string) {
		return this.rooms.get(bare(jid));
	}

	has(jid: string) {
		return this.rooms.has(bare(jid));
	}

	joinedJids() {
		return [...this.rooms.values()].filter((room) => room.joined).map((room) => room.jid);
	}

	nameOf(jid: string) {
		const roomJid = bare(jid);
		return this.rooms.get(roomJid)?.name ?? this.titles.get(roomJid) ?? localOf(roomJid);
	}

	// joining and leaving

	/** starts joining the rooms the bookmarks say to. READY lists them before they let us in */
	async start() {
		const items = await this.host
			.client()
			.iqCaller.request(xml('iq', {type: 'get'}, xml('pubsub', {xmlns: NS.pubsub}, xml('items', {node: NS.bookmarks}))))
			.then((result) => result.getChild('pubsub', NS.pubsub)?.getChild('items')?.getChildren('item') ?? [])
			// no bookmarks yet
			.catch(() => []);
		const titles = await this.host.kv.entries<string>('room:title:').catch(() => []);
		for (const [key, title] of titles) this.titles.set(key.slice('room:title:'.length), title);
		// A fresh stream has lost the old room memberships.
		for (const jid of this.joinedJids()) {
			const room = this.rooms.get(jid)!;
			room.joined = false;
			this.joinInBackground(jid, room.nick, room.name);
		}
		this.applyBookmarks(items);
	}

	/** resolves once every room we are joining let us in, or after a while when some are slow */
	async settled() {
		await Promise.race([
			Promise.allSettled([...this.joining.values()]),
			new Promise((resolve) => setTimeout(resolve, START_WAIT)),
		]);
	}

	private joinInBackground(jid: string, nick: string, name: string | null) {
		void this.join(jid, nick, name).catch((error: unknown) => {
			console.warn(`[Rooms] could not join ${jid}`, error);
		});
	}

	/** bookmarks that were added or changed, here or by another client of ours */
	applyBookmarks(items: Array<Element>) {
		for (const item of items) {
			const conference = item.getChild('conference', NS.bookmarks);
			const jid = bare(item.attrs.id);
			if (!conference || !jid) continue;
			const autojoin = conference.attrs.autojoin === 'true' || conference.attrs.autojoin === '1';
			if (!autojoin) continue;
			const nick = conference.getChildText('nick') || localOf(this.host.me);
			this.joinInBackground(jid, nick, conference.attrs.name ?? null);
			const room = this.rooms.get(jid);
			if (room) room.bookmarked = true;
		}
	}

	/** bookmarks another client of ours removed */
	applyRetractions(ids: Array<string>) {
		for (const id of ids) {
			const room = this.rooms.get(bare(id));
			if (room) void this.leave(room.jid, {keepBookmark: true});
		}
	}

	/** gets into a room, resolving once the room says we are in. a taken nickname gets a _ */
	join(jid: string, nick = localOf(this.host.me), name: string | null = null): Promise<Room> {
		const roomJid = bare(jid);
		const existing = this.rooms.get(roomJid);
		if (existing?.joined) return Promise.resolve(existing);
		const pending = this.joining.get(roomJid);
		if (pending) return pending;
		const room: Room = {
			jid: roomJid,
			nick,
			name: name ?? existing?.name ?? null,
			subject: null,
			occupants: new Map(),
			joined: false,
			secret: false,
			bookmarked: existing?.bookmarked ?? false,
			joinedAt: existing?.joinedAt ?? new Date().toISOString(),
		};
		this.rooms.set(roomJid, room);
		const joined = new Promise<void>((resolve, reject) => {
			this.waiters.set(roomJid, {resolve, reject});
			void this.loadJids(roomJid)
				.then(() => this.sendJoin(room))
				.catch(reject);
		});
		const promise = withTimeout(joined, JOIN_TIMEOUT, `${roomJid} did not answer`).then(
			() => {
				if (this.announced) {
					this.host.emit('GUILD_CREATE', this.guildOf(room));
					this.listChanged(room);
				}
				return room;
			},
			(error: unknown) => {
				if (!room.joined && this.rooms.get(roomJid) === room) {
					if (room.bookmarked) room.occupants.clear();
					else this.rooms.delete(roomJid);
				}
				throw error;
			},
		);
		this.joining.set(roomJid, promise);
		void promise.finally(() => {
			this.joining.delete(roomJid);
			this.waiters.delete(roomJid);
		}).catch(() => {});
		return promise;
	}

	/** resolves once we are in a room, joining it again when that failed before */
	async whenJoined(jid: string) {
		const room = this.rooms.get(bare(jid));
		if (room && !room.joined) await this.join(room.jid, room.nick, room.name);
	}

	private sendJoin(room: Room) {
		return this.host
			.client()
			.send(
				xml('presence', {to: `${room.jid}/${room.nick}`}, xml('x', {xmlns: NS.muc}, xml('history', {maxstanzas: '0'}))),
			);
	}

	/** joins a room and bookmarks it, so our other clients and the next login join it too */
	async joinAndBookmark(jid: string, name: string | null = null) {
		const room = await this.join(jid, localOf(this.host.me), name);
		await this.bookmark(room);
		return room;
	}

	/** makes a new room on the group chat service of our server */
	async create(name: string) {
		const service = await this.service();
		const slug =
			name
				.toLowerCase()
				.normalize('NFKD')
				.replaceAll(/[^a-z0-9]+/g, '-')
				.replaceAll(/^-|-$/g, '')
				.slice(0, 32) || 'room';
		const suffix = crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36).slice(0, 4);
		const jid = `${slug}-${suffix}@${service}`;
		this.creating.set(jid, name);
		try {
			return await this.joinAndBookmark(jid, name);
		} finally {
			this.creating.delete(jid);
		}
	}

	async leave(jid: string, options: {keepBookmark?: boolean} = {}) {
		const room = this.rooms.get(bare(jid));
		if (!room) return;
		this.rooms.delete(room.jid);
		this.lists.delete(guildIdOf(room.jid));
		await this.host.client().send(xml('presence', {to: `${room.jid}/${room.nick}`, type: 'unavailable'}));
		this.host.emit('GUILD_DELETE', {id: guildIdOf(room.jid)});
		if (options.keepBookmark) return;
		await this.host
			.client()
			.iqCaller.request(
				xml(
					'iq',
					{type: 'set'},
					xml(
						'pubsub',
						{xmlns: NS.pubsub},
						xml('retract', {node: NS.bookmarks, notify: 'true'}, xml('item', {id: room.jid})),
					),
				),
			)
			.catch(() => {});
	}

	private async bookmark(room: Room) {
		const name = room.name ?? this.titles.get(room.jid);
		await this.host.client().iqCaller.request(
			xml(
				'iq',
				{type: 'set'},
				xml(
					'pubsub',
					{xmlns: NS.pubsub},
					xml(
						'publish',
						{node: NS.bookmarks},
						xml(
							'item',
							{id: room.jid},
							xml(
								'conference',
								{xmlns: NS.bookmarks, autojoin: 'true', ...(name ? {name} : {})},
								xml('nick', {}, room.nick),
							),
						),
					),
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
	}

	/** the group chat service of our server, from its disco items */
	private async service() {
		const client = this.host.client();
		const domain = domainOf(this.host.me);
		const result = await client.iqCaller.request(
			xml('iq', {type: 'get', to: domain}, xml('query', {xmlns: NS.discoItems})),
		);
		const items = result.getChild('query', NS.discoItems)?.getChildren('item') ?? [];
		for (const item of items) {
			const jid = item.attrs.jid;
			if (!jid) continue;
			// oxlint-disable-next-line no-await-in-loop -- a server has only a few services
			const info = await client.iqCaller
				.request(xml('iq', {type: 'get', to: jid}, xml('query', {xmlns: NS.discoInfo})))
				.catch(() => null);
			const identities = info?.getChild('query', NS.discoInfo)?.getChildren('identity') ?? [];
			if (identities.some((identity) => identity.attrs.category === 'conference' && identity.attrs.type === 'text')) {
				return jid;
			}
		}
		throw new Error(`${domain} has no group chat service`);
	}

	/** the settings of a room we made: kept when everyone leaves, with the name it was made with */
	private async configure(room: Room) {
		const name = this.creating.get(room.jid) ?? room.name;
		await this.host.client().iqCaller.request(
			xml(
				'iq',
				{type: 'set', to: room.jid},
				xml(
					'query',
					{xmlns: NS.mucOwner},
					xml(
						'x',
						{xmlns: NS.form, type: 'submit'},
						xml('field', {var: 'FORM_TYPE', type: 'hidden'}, xml('value', {}, `${NS.muc}#roomconfig`)),
						field('muc#roomconfig_persistentroom', '1'),
						name ? field('muc#roomconfig_roomname', name) : null,
					),
				),
			),
		);
	}

	/** the name of a room and whether it is private, from its disco info */
	private async refresh(room: Room) {
		const info = await this.host
			.client()
			.iqCaller.request(xml('iq', {type: 'get', to: room.jid}, xml('query', {xmlns: NS.discoInfo})))
			.catch(() => null);
		const query = info?.getChild('query', NS.discoInfo);
		if (!query) return;
		const features = new Set(query.getChildren('feature').map((feature) => feature.attrs.var));
		room.secret = features.has('muc_membersonly') && features.has('muc_nonanonymous');
		const title = query.getChild('identity')?.attrs.name;
		if (!title || room.name) return;
		this.titles.set(room.jid, title);
		await this.host.kv.set(`room:title:${room.jid}`, title).catch((error: unknown) => {
			console.warn(`[Rooms] could not keep the name of ${room.jid}`, error);
		});
	}

	// occupants

	/** handles the presence of a room or someone in it. false when it is not about a room */
	handlePresence(stanza: Element) {
		const from = stanza.attrs.from ?? '';
		const roomJid = bare(from);
		const muc = stanza.getChild('x', NS.mucUser);
		const room = this.rooms.get(roomJid);
		if (!room) return Boolean(muc);
		const nick = resourceOf(from);
		const type = stanza.attrs.type;
		const item = muc?.getChild('item');
		const realJid = item?.attrs.jid ? bare(item.attrs.jid) : undefined;
		if (type !== 'error' && type !== 'unavailable') {
			// a picture hash in the presence, or else the picture is asked for once
			const key = nick ? (realJid ?? this.realJidOf(roomJid, nick) ?? `${roomJid}/${nick}`) : roomJid;
			this.host.photo(key, photoOf(stanza));
		}

		if (type === 'error') {
			const error = stanza.getChild('error');
			if (error?.getChild('conflict') && !room.joined) {
				room.nick = `${room.nick}_`;
				void this.sendJoin(room);
				return true;
			}
			this.waiters.get(roomJid)?.reject(new Error(errorText(error)));
			return true;
		}
		if (!nick) return true;

		const codes = new Set(muc?.getChildren('status').map((status) => status.attrs.code));
		const self = codes.has('110') || nick === room.nick;
		if (realJid) void this.rememberJid(roomJid, nick, realJid);

		if (type === 'unavailable') {
			// a new nickname, theirs or ours: the next presence brings them back under it
			if (codes.has('303')) {
				if (self && item?.attrs.nick) room.nick = item.attrs.nick;
			} else if (self) {
				// kicked, banned or the room went away
				this.rooms.delete(roomJid);
				this.host.emit('GUILD_DELETE', {id: guildIdOf(roomJid)});
				return true;
			}
			const gone = room.occupants.get(nick);
			room.occupants.delete(nick);
			if (room.joined && gone) {
				const user = this.userOfOccupant(room, nick, gone.jid);
				this.host.emit('GUILD_MEMBER_REMOVE', {guild_id: guildIdOf(roomJid), user});
				this.presenceChanged(room, nick, gone.jid, 'offline');
				this.listChanged(room);
			}
			return true;
		}

		const known = room.occupants.has(nick);
		const occupant: Occupant = {
			nick,
			role: item?.attrs.role ?? 'participant',
			affiliation: item?.attrs.affiliation ?? 'none',
			status: statusOfShow(stanza.getChildText('show')),
			...(realJid ? {jid: realJid} : {}),
		};
		room.occupants.set(nick, occupant);

		if (self && !room.joined) {
			const waiter = this.waiters.get(roomJid);
			// a room we just made stays locked until its settings are accepted
			const ready = codes.has('201') ? this.configure(room) : Promise.resolve();
			void ready
				.then(() => this.refresh(room))
				.then(() => {
					room.joined = true;
					waiter?.resolve();
				})
				.catch((error: unknown) => waiter?.reject(error instanceof Error ? error : new Error(String(error))));
			return true;
		}
		if (!room.joined) return true;
		const member = this.memberOf(room, occupant);
		this.host.emit(known ? 'GUILD_MEMBER_UPDATE' : 'GUILD_MEMBER_ADD', {guild_id: guildIdOf(roomJid), ...member});
		this.presenceChanged(room, nick, occupant.jid, occupant.status);
		this.listChanged(room);
		return true;
	}

	/** the presence of someone fluxer only knows from a room. contacts get theirs from the roster */
	private presenceChanged(room: Room, nick: string, jid: string | undefined, status: Status) {
		const real = jid ?? this.realJidOf(room.jid, nick);
		if (nick === room.nick || (real && (real === this.host.me || this.host.isContact(real)))) return;
		const user = this.userOfOccupant(room, nick, real);
		this.host.emit('PRESENCE_UPDATE', {user: {id: user.id}, status, guild_id: guildIdOf(room.jid)});
	}

	/** the picture of a room changed, which is the icon of its community */
	iconChanged(jid: string) {
		const room = this.rooms.get(bare(jid));
		if (room && this.announced) this.host.emit('GUILD_UPDATE', this.guildOf(room).properties);
	}

	/** the picture of someone known only by `room/nick` changed */
	occupantAvatarChanged(key: string) {
		const [roomJid = '', ...rest] = key.split('/');
		const room = this.rooms.get(roomJid);
		if (room) this.host.emit('USER_UPDATE', this.userOfOccupant(room, rest.join('/')));
	}

	setSubject(jid: string, subject: string) {
		const room = this.rooms.get(bare(jid));
		if (!room) return;
		room.subject = subject || null;
		if (room.joined) this.host.emit('CHANNEL_UPDATE', this.channelOf(room));
	}

	private async loadJids(room: string) {
		if (this.jids.has(room)) return;
		let saved: Array<[string, string]> | undefined;
		try {
			saved = await this.host.kv.get<Array<[string, string]>>(`room:jids:${room}`);
		} catch (error) {
			console.warn(`[Rooms] could not load known jids for ${room}`, error);
		}
		if (!this.jids.has(room)) this.jids.set(room, new Map(saved ?? []));
	}

	private async rememberJid(room: string, nick: string, jid: string) {
		await this.loadJids(room);
		const known = this.jids.get(room)!;
		if (known.get(nick) === jid) return;
		known.set(nick, jid);
		await this.host.kv.set(`room:jids:${room}`, [...known]).catch((error: unknown) => {
			console.warn(`[Rooms] could not save known jids for ${room}`, error);
		});
	}

	/** the real jid behind a nickname, if the room ever showed it */
	realJidOf(room: string, nick: string) {
		const roomJid = bare(room);
		return this.rooms.get(roomJid)?.occupants.get(nick)?.jid ?? this.jids.get(roomJid)?.get(nick);
	}

	/** everyone who belongs to a room, by real jid: its member lists and whoever is in it now */
	async members(jid: string) {
		const room = this.rooms.get(bare(jid));
		if (!room) return [];
		const lists = await Promise.all(
			['owner', 'admin', 'member'].map((affiliation) =>
				this.host
					.client()
					.iqCaller.request(
						xml('iq', {type: 'get', to: room.jid}, xml('query', {xmlns: NS.mucAdmin}, xml('item', {affiliation}))),
					)
					.then((result) =>
						(result.getChild('query', NS.mucAdmin)?.getChildren('item') ?? []).flatMap((item) =>
							item.attrs.jid ? [bare(item.attrs.jid)] : [],
						),
					)
					// only admins may see some lists
					.catch(() => []),
			),
		);
		const present = [...room.occupants.values()].flatMap((occupant) => (occupant.jid ? [occupant.jid] : []));
		return [...new Set([...lists.flat(), ...present])].filter((member) => member !== this.host.me);
	}

	// the shapes of fluxer-schema

	/** a nickname in a room as a fluxer user: the real one when the room shows who it is */
	userOfOccupant(room: Room, nick: string, jid = this.realJidOf(room.jid, nick)): UserWire {
		if (nick === room.nick) return this.host.userOf(this.host.me);
		if (jid) return this.host.userOf(jid);
		return {
			id: userIdOf(`${room.jid}/${nick}`),
			username: nick,
			discriminator: '0000',
			global_name: nick,
			avatar: this.host.avatarOf(`${room.jid}/${nick}`),
			avatar_color: null,
			bot: false,
			system: false,
			flags: 0,
		};
	}

	memberOf(room: Room, occupant: Pick<Occupant, 'nick' | 'jid'>) {
		return {
			user: this.userOfOccupant(room, occupant.nick, occupant.jid),
			nick: occupant.nick,
			avatar: null,
			banner: null,
			accent_color: null,
			roles: [],
			joined_at: room.joinedAt,
			mute: false,
			deaf: false,
			communication_disabled_until: null,
			profile_flags: 0,
		};
	}

	/**
	 * someone for their profile card, from the id of a member: who it is, and the rooms you share.
	 * a room that hides who its people are has a user per nickname, which can have left by now
	 */
	profileOf(userId: string, guildId: string | null) {
		const shared = [...this.rooms.values()].flatMap((room) => {
			const occupant = [...room.occupants.values()].find(
				({nick, jid}) => this.userOfOccupant(room, nick, jid).id === userId,
			);
			return occupant ? [{id: guildIdOf(room.jid), member: this.memberOf(room, occupant)}] : [];
		});
		const user = shared[0]?.member.user ?? this.absentUser(userId);
		if (!user) return null;
		return {
			user,
			user_profile: {bio: null, pronouns: null, banner: null, banner_color: null, accent_color: null},
			guild_member: shared.find(({id}) => id === guildId)?.member,
			timezone_offset: null,
			mutual_friends: [],
			mutual_guilds: shared.map(({id, member}) => ({id, nick: member.nick})),
		};
	}

	/** someone who is in none of your rooms now: a contact, or a nickname that left */
	private absentUser(userId: string) {
		const jid = jidOfUser(userId);
		if (!jid) return null;
		const nick = resourceOf(jid);
		if (!nick) return this.host.userOf(jid);
		const room = this.rooms.get(bare(jid));
		return room ? this.userOfOccupant(room, nick) : null;
	}

	channelOf(room: Room) {
		return {
			id: channelIdOf(room.jid),
			guild_id: guildIdOf(room.jid),
			// a room has one conversation, named as in the earlier client
			name: 'chat',
			topic: room.subject,
			type: ChannelTypes.GUILD_TEXT,
			position: 0,
			parent_id: null,
			permission_overwrites: [],
			last_message_id: this.host.lastMessageOf(room.jid),
			nsfw: false,
			rate_limit_per_user: 0,
		};
	}

	/** a room as the GUILD_CREATE of a community: one channel, everyone may read and write */
	guildOf(room: Room) {
		const id = guildIdOf(room.jid);
		const occupants = [...room.occupants.values()];
		// we are a member from the start, also of a room that did not let us in yet
		if (!occupants.some(({nick}) => nick === room.nick)) {
			occupants.push({
				nick: room.nick,
				role: 'participant',
				affiliation: 'none',
				status: 'online',
				jid: this.host.me,
			});
		}
		return {
			id,
			properties: {
				id,
				name: this.nameOf(room.jid),
				icon: this.host.avatarOf(room.jid),
				banner: null,
				splash: null,
				splash_card_alignment: GuildSplashCardAlignment.CENTER,
				embed_splash: null,
				vanity_url_code: null,
				// the room itself, so no one gets the settings of an owner that would do nothing
				owner_id: userIdOf(room.jid),
				// where fluxer goes after making a community
				system_channel_id: channelIdOf(room.jid),
				system_channel_flags: 0,
				rules_channel_id: null,
				afk_channel_id: null,
				afk_timeout: 300,
				features: [],
				badge_ids: [],
				verification_level: 0,
				mfa_level: 0,
				nsfw_level: 0,
				nsfw: false,
				content_warning_level: 0,
				content_warning_text: null,
				explicit_content_filter: 0,
				default_message_notifications: 0,
				disabled_operations: 0,
				message_history_cutoff: null,
				self_assignable_role_sections: [],
				member_count: occupants.length,
			},
			channels: [this.channelOf(room)],
			emojis: [],
			stickers: [],
			members: occupants.map((occupant) => this.memberOf(room, occupant)),
			member_count: occupants.length,
			online_count: occupants.length,
			presences: occupants.map((occupant) => ({
				user: {id: this.userOfOccupant(room, occupant.nick, occupant.jid).id},
				status: occupant.status,
			})),
			roles: [
				{
					id,
					name: '@everyone',
					color: 0,
					position: 0,
					permissions: String(ROOM_PERMISSIONS),
					hoist: false,
					mentionable: false,
					icon: null,
					unicode_emoji: null,
				},
			],
			joined_at: room.joinedAt,
		};
	}

	/**
	 * a room as the invite fluxer shows before joining: the address of a room is its invite code.
	 * null when the room does not exist
	 */
	async invite(code: string) {
		const jid = bare(decodeURIComponent(code).replace(/^xmpp:/, '').replace(/\?.*$/, ''));
		if (!jid.includes('@')) return null;
		const info = await this.host
			.client()
			.iqCaller.request(xml('iq', {type: 'get', to: jid}, xml('query', {xmlns: NS.discoInfo})))
			.catch(() => null);
		const query = info?.getChild('query', NS.discoInfo);
		if (!query?.getChildren('identity').some((identity) => identity.attrs.category === 'conference')) return null;
		const known = this.rooms.get(jid);
		const fields = query.getChild('x', NS.form)?.getChildren('field') ?? [];
		const occupants = Number(fields.find((one) => one.attrs.var === 'muc#roominfo_occupants')?.getChildText('value'));
		let count = Number.isFinite(occupants) ? occupants : 0;
		if (known?.joined) count = known.occupants.size;
		const name = known?.name ?? (query.getChild('identity')?.attrs.name || localOf(jid));
		return {
			jid,
			wire: {
				code: jid,
				type: 0,
				guild: {
					id: guildIdOf(jid),
					name,
					icon: null,
					banner: null,
					splash: null,
					splash_card_alignment: GuildSplashCardAlignment.CENTER,
					features: [],
					verification_level: 0,
					nsfw: false,
					nsfw_level: 0,
				},
				channel: {id: channelIdOf(jid), name: 'chat', type: ChannelTypes.GUILD_TEXT},
				inviter: null,
				member_count: count,
				presence_count: count,
				expires_at: null,
				temporary: false,
			},
		};
	}

	/** the communities for READY. rooms that let us in after it are announced again, with their people */
	guilds() {
		this.announced = true;
		return [...this.rooms.values()].map((room) => this.guildOf(room));
	}

	// the member list

	/** the member lists fluxer opened or closed, and the communities it wants synced (gateway op 14) */
	subscribe(
		subscriptions: Record<string, {member_list_channels?: Record<string, Array<[number, number]>>; sync?: boolean}>,
	) {
		for (const [guildId, subscription] of Object.entries(subscriptions)) {
			const room = [...this.rooms.values()].find((candidate) => guildIdOf(candidate.jid) === guildId);
			if (!room) {
				this.lists.delete(guildId);
				continue;
			}
			// fluxer asks again and again until it has this
			if (subscription.sync && room.joined) this.host.emit('GUILD_SYNC', this.guildOf(room));
			const channels = subscription.member_list_channels;
			if (!channels) continue;
			const ranges = Object.values(channels).flat();
			if (ranges.length === 0) {
				this.lists.delete(guildId);
				continue;
			}
			this.lists.set(guildId, ranges);
			// a room we are still joining sends its list once we are in
			if (room.joined) this.host.emit('GUILD_MEMBER_LIST_UPDATE', this.memberList(room, ranges));
		}
	}

	private listChanged(room: Room) {
		const ranges = this.lists.get(guildIdOf(room.jid));
		if (ranges) this.host.emit('GUILD_MEMBER_LIST_UPDATE', this.memberList(room, ranges));
	}

	/** everyone in a room, under one online group: whoever is in a room is online */
	private memberList(room: Room, ranges: Array<[number, number]>) {
		const occupants = [...room.occupants.values()].toSorted((a, b) => a.nick.localeCompare(b.nick));
		const group = {id: 'online', count: occupants.length};
		const items = [
			{group},
			...occupants.map((occupant) => ({member: {...this.memberOf(room, occupant), presence: {status: occupant.status}}})),
		];
		return {
			guild_id: guildIdOf(room.jid),
			id: 'everyone',
			channel_id: channelIdOf(room.jid),
			member_count: occupants.length,
			online_count: occupants.length,
			groups: [group],
			ops: ranges.map(([start, end]) => {
				const last = Math.min(end, start + MEMBER_LIST_RANGE_MAX_SPAN);
				return {op: 'SYNC', range: [start, last], items: items.slice(start, last + 1)};
			}),
		};
	}
}
