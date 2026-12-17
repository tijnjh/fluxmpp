// SPDX-License-Identifier: AGPL-3.0-or-later
import type {UserWire} from './Rooms';

export const REACTIONS = 'urn:xmpp:reactions:0';
export const REPLY = 'urn:xmpp:reply:0';

type Preview = {id: string; channel_id: string; author: UserWire; content: string; timestamp: string};
type Target = {id: string; to: string; wire: Preview};
type Vote = {user: UserWire; names: Set<string>; time: number};

// XEP-0444 replaces one sender's entire set, including when the set becomes empty.
export class Interactions {
	private targets = new Map<string, Target>();
	private byStanza = new Map<string, Preview>();
	private votes = new Map<string, Map<string, Vote>>();

	remember(wire: Preview, to: string, id: string) {
		const key = wire.channel_id + '/' + id;
		const preview = {...wire} as Preview & {reactions?: unknown; referenced_message?: unknown};
		delete preview.reactions;
		delete preview.referenced_message;
		this.targets.set(wire.id, {wire: preview, to, id});
		this.byStanza.set(key, preview);
	}
	roomEcho(message: string, id: string) {
		const target = this.targets.get(message);
		if (target) this.remember(target.wire, target.to, id);
	}
	find(channel: string, message: string) {
		const target = this.targets.get(message);
		return target?.wire.channel_id === channel ? target : undefined;
	}
	target(channel: string, message: string) {
		const target = this.find(channel, message);
		if (!target) throw new Error('Message unavailable in this chat');
		return target;
	}
	reply(channel: string, id: string) {
		const wire = this.byStanza.get(channel + '/' + id);
		if (!wire) return {};
		return {
			type: 19,
			message_reference: {channel_id: channel, message_id: wire.id, type: 0},
			referenced_message: {...wire, referenced_message: null},
		};
	}
	names(channel: string, id: string, user: string) {
		return new Set(this.votes.get(channel + '/' + id)?.get(user)?.names);
	}
	users(channel: string, message: string, name: string) {
		const {id} = this.target(channel, message);
		return [...(this.votes.get(channel + '/' + id)?.values() ?? [])]
			.filter((v) => v.names.has(name))
			.map((v) => v.user);
	}
	replace(
		channel: string,
		id: string,
		user: UserWire,
		names: Set<string>,
		time: number,
		emit?: (event: string, data: unknown) => void,
	) {
		const key = channel + '/' + id;
		const votes = this.votes.get(key) ?? new Map<string, Vote>();
		const old = votes.get(user.id);
		if (old && old.time > time) return;
		votes.set(user.id, {user, names, time});
		this.votes.set(key, votes);
		const wire = this.byStanza.get(key);
		if (!wire || !emit) return;
		for (const name of new Set([...(old?.names ?? []), ...names])) {
			const added = names.has(name);
			if (added === Boolean(old?.names.has(name))) continue;
			emit(added ? 'MESSAGE_REACTION_ADD' : 'MESSAGE_REACTION_REMOVE', {
				channel_id: channel,
				message_id: wire.id,
				user_id: user.id,
				emoji: {id: null, name},
			});
		}
	}
	summary(channel: string, id: string, self: string) {
		const counts = new Map<string, {emoji: {name: string; id: null}; count: number; me: boolean}>();
		for (const vote of this.votes.get(channel + '/' + id)?.values() ?? []) {
			for (const name of vote.names) {
				const entry = counts.get(name) ?? {emoji: {name, id: null}, count: 0, me: false};
				entry.count++;
				entry.me ||= vote.user.id === self;
				counts.set(name, entry);
			}
		}
		return [...counts.values()];
	}
}
