// SPDX-License-Identifier: AGPL-3.0-or-later

// xmppcord: the omemo keys of the account and of the people it talks to, for the settings

import type {Omemo} from '@app/xmpp/Omemo';
import {xml} from '@xmpp/client';
import type {Element} from '@xmpp/xml';
import {observable, runInAction} from 'mobx';

const HINTS = 'urn:xmpp:hints';

export interface DeviceKey {
	device: number;
	/** null when the device has no key on the server, so nobody can encrypt for it */
	fingerprint: string | null;
	/** whether our messages are encrypted for this key */
	trusted: boolean;
	/** whether it is this browser */
	current: boolean;
	/** when one of our own browsers last started, in ms */
	seen: number | null;
}

interface Session {
	readonly me: string;
	omemo(): Omemo | null;
	/** rejects when the server does not answer */
	online(): Promise<void>;
	send(stanza: Element): Promise<unknown>;
	/** runs after the messages that wait to be decrypted */
	enqueue<T>(work: () => Promise<T>): Promise<T>;
}

export class OmemoKeys {
	constructor(private readonly session: Session) {}

	get me() {
		return this.session.me;
	}

	private get omemo() {
		const omemo = this.session.omemo();
		if (!omemo) throw new Error('OMEMO does not run');
		return omemo;
	}

	async people() {
		return this.omemo.people();
	}

	async of(jid: string) {
		return this.omemo.keysOf(jid);
	}

	async setTrust(jid: string, fingerprint: string, trusted: boolean) {
		await this.omemo.setTrust(jid, fingerprint, trusted);
	}

	/** new sessions with the devices of someone, for when messages do not decrypt */
	async reset(jid: string) {
		await this.session.online();
		await this.session.enqueue(async () => {
			const transport = await this.omemo.reset(jid);
			if (!transport) return;
			await this.session.send(
				xml('message', {to: jid, type: 'chat', id: crypto.randomUUID()}, transport, xml('store', {xmlns: HINTS})),
			);
		});
	}

	/** new sessions with everyone, and with our own other devices. it gives the people for whom that did not work */
	async resetAll() {
		await this.session.online();
		const failed = [];
		for (const jid of new Set([this.me, ...(await this.omemo.withSessions())])) {
			try {
				// oxlint-disable-next-line no-await-in-loop -- one by one, so messages can come in between
				await this.reset(jid);
			} catch (error) {
				console.warn('[OmemoKeys] could not reset the keys of', jid, error);
				if (jid !== this.me) failed.push(jid);
			}
		}
		return failed;
	}

	/** a new key for this browser, with a new fingerprint */
	async renew() {
		await this.session.online();
		await this.session.enqueue(() => this.omemo.renew());
	}

	/** takes devices of our own out of the list, so nobody encrypts for them anymore */
	async remove(devices: Array<number>) {
		await this.session.online();
		await this.session.enqueue(() => this.omemo.removeDevices(devices));
	}
}

/** the keys of the account that is signed in */
export const activeKeys = observable.box<OmemoKeys | null>(null, {deep: false});
export const showKeys = (keys: OmemoKeys | null) => runInAction(() => activeKeys.set(keys));
