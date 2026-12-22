// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * xmppcord: the user settings that fluxer keeps on its server. xmpp has no place for them, so this
 * browser keeps them, and answers as the server does. without this the app never says that the
 * settings are loaded, and then it does not save any preference
 */

import type {Kv} from '@app/xmpp/Kv';
import {
	RenderSpoilers,
	StickerAnimationOptions,
	TimeFormatTypes,
	TimestampFormatTypes,
} from '@fluxer/constants/src/UserConstants';

const KEY = 'settings';
const ROOMS_KEY = 'room-settings';

type Wire = Record<string, unknown>;

/** the values that UserSettings.ts starts with. what is not here, such as the language, stays as the app has it */
const DEFAULTS: Wire = {
	flags: 0,
	status: 'online',
	time_format: TimeFormatTypes.AUTO,
	timestamp_format: TimestampFormatTypes.AUTO,
	restricted_guilds: [],
	bot_restricted_guilds: [],
	default_guilds_restricted: false,
	bot_default_guilds_restricted: false,
	inline_attachment_media: true,
	inline_embed_media: true,
	gif_auto_play: true,
	render_embeds: true,
	render_reactions: true,
	animate_emoji: true,
	animate_stickers: StickerAnimationOptions.ALWAYS_ANIMATE,
	render_spoilers: RenderSpoilers.ON_CLICK,
	message_display_compact: false,
	developer_mode: false,
	friend_source_flags: 0,
	incoming_call_flags: 0,
	group_dm_add_permission_flags: 0,
	guild_folders: [],
	custom_status: null,
	afk_timeout: 600,
	synced_preferences: null,
};

export class Settings {
	private saved: Wire = {};
	/** what is muted and what notifies, for each room. the direct chats are together under @me */
	private rooms: Record<string, Wire> = {};
	private loading: Promise<void> | null = null;

	constructor(private readonly kv: Kv) {}

	load() {
		this.loading ??= Promise.all([this.kv.get<Wire>(KEY), this.kv.get<Record<string, Wire>>(ROOMS_KEY)])
			.then(([saved, rooms]) => {
				this.saved = saved ?? {};
				this.rooms = rooms ?? {};
			})
			.catch((error) => console.warn('[xmpp] the settings were not read', error));
		return this.loading;
	}

	wire() {
		return {...DEFAULTS, ...this.saved};
	}

	async change({synced_preferences_base_hash: _, ...changes}: Wire) {
		await this.load();
		this.saved = {...this.saved, ...changes};
		await this.kv.set(KEY, this.saved);
		return this.wire();
	}

	roomsWire() {
		return Object.entries(this.rooms).map(([id, settings]) => ({...settings, guild_id: id === '@me' ? null : id}));
	}

	async changeRoom(id: string, changes: Wire) {
		await this.load();
		const {channel_overrides: overrides, ...rest} = changes;
		const next = {...this.rooms[id], ...rest};
		if (overrides !== undefined) next.channel_overrides = overrides ?? {};
		this.rooms = {...this.rooms, [id]: next};
		await this.kv.set(ROOMS_KEY, this.rooms);
		return {...next, guild_id: id === '@me' ? null : id};
	}
}
