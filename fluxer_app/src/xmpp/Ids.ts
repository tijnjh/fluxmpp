// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: fluxer knows everything by a snowflake, xmpp by a jid or a stanza id. contacts, their
 * direct message channels, and rooms with their one channel get a snowflake the first time we see
 * them, kept in local storage so they stay the same after a reload. a message gets one from its
 * time and a hash of its key, so a live copy, a carbon and the archived copy of one message all
 * land on the same id
 */

import {getProtectedLocalStorage} from '@app/features/platform/state/ProtectedWebStorage';
import {STORED_NAME} from '@app/xmpp/StoredName';
import {createSnowflake, createSnowflakeGenerator} from '@fluxer/snowflake/src/Snowflake';

const STORAGE_KEY = `${STORED_NAME}:ids`;
const generator = createSnowflakeGenerator();

interface Stored {
	users: Record<string, string>;
	channels: Record<string, string>;
	guilds: Record<string, string>;
}

function load(): Stored {
	try {
		const saved = JSON.parse(getProtectedLocalStorage()?.getItem(STORAGE_KEY) ?? 'null') as Partial<Stored> | null;
		if (saved?.users && saved.channels) return {users: saved.users, channels: saved.channels, guilds: saved.guilds ?? {}};
	} catch {}
	return {users: {}, channels: {}, guilds: {}};
}

const stored = load();
const jidByUser = new Map(Object.entries(stored.users).map(([jid, id]) => [id, jid]));
const jidByChannel = new Map(Object.entries(stored.channels).map(([jid, id]) => [id, jid]));
const jidByGuild = new Map(Object.entries(stored.guilds).map(([jid, id]) => [id, jid]));

function save() {
	try {
		getProtectedLocalStorage()?.setItem(STORAGE_KEY, JSON.stringify(stored));
	} catch {}
}

function idFor(table: Record<string, string>, reverse: Map<string, string>, jid: string) {
	let id = table[jid];
	if (!id) {
		id = generator.generate().toString();
		table[jid] = id;
		reverse.set(id, jid);
		save();
	}
	return id;
}

/** the user snowflake of a bare jid */
export const userIdOf = (jid: string) => idFor(stored.users, jidByUser, jid);
/** the snowflake of the direct message channel with a bare jid */
export const channelIdOf = (jid: string) => idFor(stored.channels, jidByChannel, jid);
export const jidOfUser = (id: string) => jidByUser.get(id);
export const jidOfChannel = (id: string) => jidByChannel.get(id);
/** the snowflake of the community a room is shown as. its one channel is channelIdOf the room */
export const guildIdOf = (jid: string) => idFor(stored.guilds, jidByGuild, jid);
export const jidOfGuild = (id: string) => jidByGuild.get(id);

/** 32 bits of fnv-1a, enough to tell apart the messages of one millisecond */
function hash(text: string) {
	let value = 0x81_1c_9d_c5;
	for (let index = 0; index < text.length; index++) {
		value ^= text.charCodeAt(index);
		value = Math.imul(value, 0x01_00_01_93);
	}
	return value >>> 0;
}

/** the snowflake of a message, from when it was sent and the key that names it in xmpp */
export function messageIdOf(key: string, time: number) {
	const bits = hash(key);
	return createSnowflake({timestamp: time, workerId: bits & 0x3_ff, sequence: (bits >>> 10) & 0xf_ff}).toString();
}
