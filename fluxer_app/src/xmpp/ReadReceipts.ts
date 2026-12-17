// SPDX-License-Identifier: AGPL-3.0-or-later
import {observable, runInAction} from 'mobx';

export const MARKERS = 'urn:xmpp:chat-markers:0';

// One position per reader. Archive pages can arrive out of chronological order,
// and a marker can arrive before the referenced message or its room echo.
export class ReadReceipts {
	private positions = new Map<string, {key: string; time: number}>();
	private pending = new Map<string, Set<string>>();
	private messages = new Map<string, string>();
	private audiences = observable.map<string, readonly string[]>({}, {deep: false});
	private latest = observable.map<string, string>();
	private readers = observable.map<string, string[]>({}, {deep: false});

	setAudience(message: string, users: string[]) {
		if (this.audiences.has(message)) return;
		runInAction(() => this.audiences.set(message, [...new Set(users)]));
	}
	everyone(channel: string, message: string) {
		const audience = this.audiences.get(message);
		return (
			!!audience?.length &&
			audience.every((user) => {
				const latest = this.latest.get(channel + '/' + user);
				return latest === message || (latest != null && BigInt(latest) >> 22n > BigInt(message) >> 22n);
			})
		);
	}
	remember(channel: string, id: string, message: string) {
		const key = channel + '/' + id;
		if (this.messages.has(key)) return;
		this.messages.set(key, message);
		for (const user of this.pending.get(key) ?? []) this.move(channel, user, undefined, message);
		this.pending.delete(key);
	}
	displayed(channel: string, id: string, user: string, time: number) {
		const reader = channel + '/' + user;
		const old = this.positions.get(reader);
		if (!Number.isFinite(time) || (old && old.time > time)) return;
		const key = channel + '/' + id;
		if (old) this.pending.get(old.key)?.delete(user);
		this.positions.set(reader, {key, time});
		if (!this.messages.has(key)) {
			const waiting = this.pending.get(key) ?? new Set<string>();
			waiting.add(user);
			this.pending.set(key, waiting);
		}
		this.move(channel, user, old && this.messages.get(old.key), this.messages.get(key));
	}
	private move(channel: string, user: string, from?: string, to?: string) {
		if (from === to) return;

		runInAction(() => {
			if (to) this.latest.set(channel + '/' + user, to);
			else this.latest.delete(channel + '/' + user);
			if (from) {
				const rest = this.forMessage(from).filter((id) => id !== user);
				if (rest.length) this.readers.set(from, rest);
				else this.readers.delete(from);
			}
			if (to) this.readers.set(to, [...this.forMessage(to), user]);
		});
	}
	forMessage(message: string): readonly string[] {
		return this.readers.get(message) ?? [];
	}
}

export const activeReceipts = observable.box<ReadReceipts | null>(null, {deep: false});
export function showReceipts(receipts: ReadReceipts | null) {
	runInAction(() => activeReceipts.set(receipts));
}
