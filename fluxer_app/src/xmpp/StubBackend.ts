// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * xmppcord: made up data for the spike, in the wire shapes of fluxer-schema. this is the part xmpp
 * replaces: the roster becomes users, chats become channels, and stanzas become messages
 */

import {createSnowflakeGenerator} from '@fluxer/snowflake/src/Snowflake';

const snowflakes = createSnowflakeGenerator();
export const nextId = () => snowflakes.generate().toString();

type Listener = (event: string, data: unknown) => void;

function userOf(id: string, username: string) {
	return {
		id,
		username,
		discriminator: '0000',
		global_name: username,
		avatar: null,
		avatar_color: null,
		bot: false,
		system: false,
		flags: 0,
	};
}

export const ME = userOf(nextId(), 'me');
export const FRIEND = userOf(nextId(), 'friend');

/** the user as READY and /users/@me give it: the partial user and the private fields fluxer reads */
export const ME_PRIVATE = {
	...ME,
	is_staff: false,
	acls: [],
	traits: [],
	email: 'me@example.org',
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
	terms_agreed_at: new Date().toISOString(),
	privacy_agreed_at: new Date().toISOString(),
	claimed: true,
	has_password: true,
	date_of_birth_required: false,
	date_of_birth_skippable: false,
	profile_restricted: false,
};

export const DM = {
	id: nextId(),
	type: 1,
	recipients: [FRIEND],
	last_message_id: null as string | null,
	flags: 0,
};

const messages = new Map<string, Array<Record<string, unknown>>>([[DM.id, []]]);
const listeners = new Set<Listener>();

export function subscribe(listener: Listener) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

function emit(event: string, data: unknown) {
	for (const listener of listeners) {
		listener(event, data);
	}
}

function messageOf(channelId: string, author: typeof ME, content: string, nonce?: string) {
	return {
		id: nextId(),
		channel_id: channelId,
		author,
		type: 0,
		flags: 0,
		content,
		timestamp: new Date().toISOString(),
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

function add(message: ReturnType<typeof messageOf>) {
	const list = messages.get(message.channel_id) ?? [];
	list.push(message);
	messages.set(message.channel_id, list);
	DM.last_message_id = message.id;
	emit('MESSAGE_CREATE', message);
}

/** newest first, like GET /channels/:id/messages */
export function listMessages(channelId: string, limit = 50) {
	return [...(messages.get(channelId) ?? [])].reverse().slice(0, limit);
}

/** what POST /channels/:id/messages does: store it, then the friend answers, as xmpp would */
export function sendMessage(channelId: string, content: string, nonce?: string) {
	const message = messageOf(channelId, ME, content, nonce);
	add(message);
	setTimeout(() => emit('TYPING_START', {channel_id: channelId, user_id: FRIEND.id, timestamp: Date.now()}), 400);
	setTimeout(() => add(messageOf(channelId, FRIEND, `you said: ${content}`)), 1500);
	return message;
}

export function readyPayload() {
	return {
		session_id: nextId(),
		guilds: [],
		user: ME_PRIVATE,
		private_channels: [DM],
		users: [FRIEND],
		relationships: [{id: FRIEND.id, type: 1, user: FRIEND, nickname: null, since: new Date().toISOString()}],
		presences: [{user: {id: FRIEND.id}, status: 'online', mobile: false, afk: false}],
		read_states: [],
		user_guild_settings: [],
		pinned_dms: [],
		notes: {},
	};
}
