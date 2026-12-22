// SPDX-License-Identifier: AGPL-3.0-or-later
import {type ObservableMap, observable, runInAction} from 'mobx';

export const MARKERS = 'urn:xmpp:chat-markers:0';

/** the last message someone read, and when */
type Position = {message: string; time: number};

/** when a message was sent, in a form to compare. the low bits of a snowflake have no order */
const sentAt = (message: string) => BigInt(message) >> 22n;

// One position per reader. Archive pages can arrive out of chronological order,
// and a marker can arrive before the referenced message or its room echo.
export class ReadReceipts {
	private markers = new Map<string, {key: string; time: number}>();
	private pending = new Map<string, Set<string>>();
	private messages = new Map<string, string>();
	private audiences = observable.map<string, ReadonlyArray<string>>({}, {deep: false});
	/** by chat, then by reader */
	private positions = observable.map<string, ObservableMap<string, Position>>({}, {deep: false});

	setAudience(message: string, users: Array<string>) {
		if (this.audiences.has(message)) return;
		runInAction(() => this.audiences.set(message, [...new Set(users)]));
	}

	remember(channel: string, id: string, message: string) {
		const key = `${channel}/${id}`;
		if (this.messages.has(key)) return;
		this.messages.set(key, message);
		for (const user of this.pending.get(key) ?? []) {
			this.move(channel, user, message, this.markers.get(`${channel}/${user}`)!.time);
		}
		this.pending.delete(key);
	}

	displayed(channel: string, id: string, user: string, time: number) {
		const reader = `${channel}/${user}`;
		const old = this.markers.get(reader);
		if (!Number.isFinite(time) || (old && old.time > time)) return;
		const key = `${channel}/${id}`;
		if (old) this.pending.get(old.key)?.delete(user);
		this.markers.set(reader, {key, time});
		const message = this.messages.get(key);
		if (message !== undefined) {
			this.move(channel, user, message, time);
			return;
		}
		// the reader stays at the old message until this one is known
		const waiting = this.pending.get(key) ?? new Set<string>();
		waiting.add(user);
		this.pending.set(key, waiting);
	}

	private move(channel: string, user: string, message: string, time: number) {
		const old = this.positions.get(channel)?.get(user);
		if (old && (old.message === message || sentAt(old.message) > sentAt(message))) return;
		runInAction(() => {
			const readers = this.positions.get(channel) ?? observable.map<string, Position>({}, {deep: false});
			readers.set(user, {message, time});
			this.positions.set(channel, readers);
		});
	}

	/** who read a message, or one after it. the order stays the same when someone reads on */
	readersOf(channel: string, message: string): Array<string> {
		const readers: Array<string> = [];
		for (const [user, {message: last}] of this.positions.get(channel) ?? []) {
			if (last === message || sentAt(last) > sentAt(message)) readers.push(user);
		}
		return readers;
	}

	/** who got a message and did not read it yet */
	missingOf(channel: string, message: string): Array<string> {
		const readers = new Set(this.readersOf(channel, message));
		return (this.audiences.get(message) ?? []).filter((user) => !readers.has(user));
	}

	everyone(channel: string, message: string) {
		return Boolean(this.audiences.get(message)?.length) && this.missingOf(channel, message).length === 0;
	}

	/** when someone read a message, as long as it is the last one they read */
	readAt(channel: string, message: string): number | undefined {
		for (const position of this.positions.get(channel)?.values() ?? []) {
			if (position.message === message) return position.time;
		}
		return undefined;
	}
}

export const activeReceipts = observable.box<ReadReceipts | null>(null, {deep: false});
export function showReceipts(receipts: ReadReceipts | null) {
	runInAction(() => activeReceipts.set(receipts));
}
