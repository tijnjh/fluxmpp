// SPDX-License-Identifier: AGPL-3.0-or-later

// fluxmpp: a backup of the text of decrypted messages in a private pep node of the account. an omemo
// message is encrypted only for the devices that existed when it was sent, so a new browser cant
// decrypt older messages. a browser that could decrypt them uploads their text here, encrypted with a
// key from the xmpp password, and a new browser downloads it when a message does not decrypt.
// each browser writes only its own items, so two browsers never overwrite each other

import {buffer, fromBase64, toBase64} from '@app/xmpp/Bytes';
import type {Kv} from '@app/xmpp/Kv';
import {STORED_NAME} from '@app/xmpp/StoredName';
import XmppActivity from '@app/xmpp/XmppActivity';
import {xml} from '@xmpp/client';
import type {Element} from '@xmpp/xml';

export const HISTORY_NS = `urn:${STORED_NAME}:history:0`;
const PUBSUB = 'http://jabber.org/protocol/pubsub';
const ITERATIONS = 310_000;
/** the most ciphertext in one item, so that a publish stays below the stanza size limit of servers */
const PART_LIMIT = 96 * 1024;
/** how much text goes into one item before it is compressed, as a first guess */
const PART_TEXT = 256 * 1024;
const FLUSH_DELAY_MS = 10_000;
const REFRESH_INTERVAL_MS = 5 * 60_000;
/** keeps the text of a bucket apart from the key of a message in the store */
const SEPARATOR = '\u0000';

type Entries = Record<string, string>;

interface HistoryTransport {
	me: () => string;
	request: (iq: Element) => Promise<Element>;
	password: () => string;
}

/** a bucket is the messages of one chat in one month, so that one item does not get too big */
function bucketOf(messageKey: string, time: number | null) {
	const chat = messageKey.slice(0, messageKey.indexOf('/'));
	const month = time === null ? 'legacy' : new Date(time).toISOString().slice(0, 7);
	return `${month}|${chat}`;
}

async function transform(data: Uint8Array, stream: CompressionStream | DecompressionStream) {
	const response = new Response(new Blob([buffer(data)]).stream().pipeThrough(stream));
	return new Uint8Array(await response.arrayBuffer());
}

export class HistoryBackup {
	private key: Promise<CryptoKey> | null = null;
	private readonly dirty = new Set<string>();
	private timer: ReturnType<typeof setTimeout> | undefined;
	private refreshing: Promise<void> | null = null;
	private lastRefresh = 0;
	private flushing: Promise<void> = Promise.resolve();

	constructor(
		private readonly transport: HistoryTransport,
		private readonly kv: Kv,
	) {}

	/** keeps the text of a message, and uploads it soon */
	async record(messageKey: string, text: string, time: number | null) {
		const bucket = bucketOf(messageKey, time);
		await this.kv.set(`history:own:${bucket}${SEPARATOR}${messageKey}`, text);
		this.dirty.add(bucket);
		clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.flush(), FLUSH_DELAY_MS);
	}

	/** one time per browser: uploads the text this browser decrypted before the backup existed */
	async backfill() {
		if (await this.kv.get<boolean>('history:backfilled')) return;
		const task = XmppActivity.begin('preparing the backup of your message history');
		try {
			await this.backfillOnce();
		} finally {
			task.end();
		}
	}

	private async backfillOnce() {
		const known = await this.kv.entries<string>('plain:');
		for (const [cacheKey, text] of known) {
			const messageKey = cacheKey.slice('plain:'.length);
			if (!messageKey.includes('/') || typeof text !== 'string') continue;
			// oxlint-disable-next-line no-await-in-loop -- one write at a time keeps the ui thread free
			await this.record(messageKey, text, null);
		}
		await this.flush();
		await this.kv.set('history:backfilled', true);
	}

	/**
	 * downloads the text that other browsers uploaded into the plaintext cache. it runs at most one
	 * time in a few minutes, as it is asked for each message that does not decrypt
	 */
	refresh() {
		if (this.refreshing) return this.refreshing;
		if (Date.now() - this.lastRefresh < REFRESH_INTERVAL_MS) return Promise.resolve();
		this.lastRefresh = Date.now();
		this.refreshing = XmppActivity.track('downloading the message history of your other browsers', (task) =>
			this.download((done, total) =>
				task.update(`downloading the message history of your other browsers (${done} of ${total})`),
			),
		)
			.catch((error: unknown) => {
				console.warn('[HistoryBackup] could not download the history', error);
				XmppActivity.fail(
					'could not download the message history of your other browsers, so some messages stay unreadable. it tries again in a few minutes',
				);
			})
			.finally(() => {
				this.refreshing = null;
			});
		return this.refreshing;
	}

	/** uploads the buckets that changed */
	flush() {
		clearTimeout(this.timer);
		this.flushing = this.flushing.then(async () => {
			const buckets = [...this.dirty];
			this.dirty.clear();
			if (!buckets.length) return;
			const task = XmppActivity.begin('backing up your message history to the server');
			let failed = false;
			for (const [index, bucket] of buckets.entries()) {
				if (buckets.length > 1)
					task.update(`backing up your message history to the server (${index + 1} of ${buckets.length})`);
				try {
					// oxlint-disable-next-line no-await-in-loop -- one publish at a time
					await this.upload(bucket);
				} catch (error) {
					console.warn('[HistoryBackup] could not upload the history', bucket, error);
					this.dirty.add(bucket);
					failed = true;
				}
			}
			task.end();
			if (failed)
				XmppActivity.fail(
					'could not back up your message history, so your other browsers cant read the newest messages yet. it tries again with the next message',
				);
		});
		return this.flushing;
	}

	private async device() {
		let device = await this.kv.get<string>('history:device');
		if (!device) {
			device = toBase64(crypto.getRandomValues(new Uint8Array(6))).replace(/[^a-z0-9]/gi, 'x');
			await this.kv.set('history:device', device);
		}
		return device;
	}

	private cryptoKey() {
		this.key ??= (async () => {
			const salt = await crypto.subtle.digest(
				'SHA-256',
				new TextEncoder().encode(`${STORED_NAME}-history:${this.transport.me()}`),
			);
			const material = await crypto.subtle.importKey(
				'raw',
				new TextEncoder().encode(this.transport.password()),
				'PBKDF2',
				false,
				['deriveKey'],
			);
			return crypto.subtle.deriveKey(
				{name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS},
				material,
				{name: 'AES-GCM', length: 256},
				false,
				['encrypt', 'decrypt'],
			);
		})();
		return this.key;
	}

	private async seal(entries: Entries) {
		const plain = await transform(new TextEncoder().encode(JSON.stringify(entries)), new CompressionStream('gzip'));
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const data = new Uint8Array(
			await crypto.subtle.encrypt({name: 'AES-GCM', iv: buffer(iv)}, await this.cryptoKey(), buffer(plain)),
		);
		return {iv, data};
	}

	private async open(item: Element): Promise<Entries> {
		const history = item.getChild('history', HISTORY_NS);
		const iv = history?.attrs.iv;
		const data = history?.getText();
		if (!iv || !data) return {};
		const plain = await crypto.subtle.decrypt(
			{name: 'AES-GCM', iv: buffer(fromBase64(iv))},
			await this.cryptoKey(),
			buffer(fromBase64(data)),
		);
		return JSON.parse(
			new TextDecoder().decode(await transform(new Uint8Array(plain), new DecompressionStream('gzip'))),
		) as Entries;
	}

	/** splits the entries of a bucket into parts that each fit in one item */
	private async parts(entries: Array<[string, string]>): Promise<Array<{iv: Uint8Array; data: Uint8Array}>> {
		if (entries.length === 0) return [];
		let size = 0;
		let end = 0;
		while (end < entries.length && (end === 0 || size < PART_TEXT)) {
			const [key, text] = entries[end] as [string, string];
			size += key.length + text.length;
			end++;
		}
		let sealed = await this.seal(Object.fromEntries(entries.slice(0, end)));
		while (sealed.data.length > PART_LIMIT && end > 1) {
			end = Math.ceil(end / 2);
			// oxlint-disable-next-line no-await-in-loop -- try a smaller part until it fits
			sealed = await this.seal(Object.fromEntries(entries.slice(0, end)));
		}
		return [sealed, ...(await this.parts(entries.slice(end)))];
	}

	private async upload(bucket: string) {
		const prefix = `history:own:${bucket}${SEPARATOR}`;
		const entries = (await this.kv.entries<string>(prefix))
			.map(([key, text]) => [key.slice(prefix.length), text] as [string, string])
			.toSorted(([a], [b]) => (a < b ? -1 : 1));
		const device = await this.device();
		const parts = await this.parts(entries);
		for (const [index, part] of parts.entries()) {
			// oxlint-disable-next-line no-await-in-loop -- one publish at a time
			await this.publish(`${bucket}|${device}|${index}`, part);
		}
	}

	private async publish(id: string, part: {iv: Uint8Array; data: Uint8Array}, maxItems = true): Promise<void> {
		const field = (name: string, value: string) => xml('field', {var: name}, xml('value', {}, value));
		try {
			await this.transport.request(
				xml(
					'iq',
					{type: 'set'},
					xml(
						'pubsub',
						{xmlns: PUBSUB},
						xml(
							'publish',
							{node: HISTORY_NS},
							xml('item', {id}, xml('history', {xmlns: HISTORY_NS, iv: toBase64(part.iv)}, toBase64(part.data))),
						),
						// only our own account can read the node, and it keeps as many items as the server allows
						xml(
							'publish-options',
							{},
							xml(
								'x',
								{xmlns: 'jabber:x:data', type: 'submit'},
								xml(
									'field',
									{var: 'FORM_TYPE', type: 'hidden'},
									xml('value', {}, 'http://jabber.org/protocol/pubsub#publish-options'),
								),
								field('pubsub#access_model', 'whitelist'),
								field('pubsub#persist_items', 'true'),
								maxItems ? field('pubsub#max_items', 'max') : null,
							),
						),
					),
				),
			);
		} catch (error) {
			// some servers do not know "max". publish again with their default number of items
			if (maxItems) return this.publish(id, part, false);
			throw error;
		}
	}

	private async download(progress: (done: number, total: number) => void) {
		let result: Element;
		try {
			result = await this.transport.request(
				xml(
					'iq',
					{type: 'get', to: this.transport.me()},
					xml('pubsub', {xmlns: PUBSUB}, xml('items', {node: HISTORY_NS})),
				),
			);
		} catch (error) {
			if ((error as {condition?: string}).condition === 'item-not-found') return;
			throw error;
		}
		const items = result.getChild('pubsub', PUBSUB)?.getChild('items')?.getChildren('item') ?? [];
		for (const [index, item] of items.entries()) {
			progress(index + 1, items.length);
			let entries: Entries;
			try {
				// oxlint-disable-next-line no-await-in-loop -- one item at a time keeps the ui thread free
				entries = await this.open(item);
			} catch (error) {
				// an item sealed with an old password
				console.warn('[HistoryBackup] could not open a history item', item.attrs.id, error);
				continue;
			}
			for (const [messageKey, text] of Object.entries(entries)) {
				// oxlint-disable-next-line no-await-in-loop
				await this.kv.set(`plain:${messageKey}`, text);
			}
		}
	}
}
