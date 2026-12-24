// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: profile pictures. a pep avatar (xep-0084) when there is one, else the photo of the
 * vcard (xep-0153), cached by hash so a reload shows them at once. fluxer knows a picture by its
 * hash, which these hashes are, and finds the picture through LocalMedia.ts. a key is a bare jid,
 * a room, or `room/nick` for someone in a room that hides who they are. ported from avatars.ts of
 * the earlier client
 */

import {buffer, fromBase64, toBase64, toHex} from '@app/xmpp/Bytes';
import type {Kv} from '@app/xmpp/Kv';
import {setLocalMedia} from '@app/xmpp/LocalMedia';
import {xml} from '@xmpp/client';
import type {Element} from '@xmpp/xml';

export const AVATAR_METADATA = 'urn:xmpp:avatar:metadata';
const AVATAR_DATA = 'urn:xmpp:avatar:data';
const PUBSUB = 'http://jabber.org/protocol/pubsub';
const VCARD = 'vcard-temp';
const VCARD_UPDATE = 'vcard-temp:x:update';

/** at most this many avatar requests at once, so a big room does not flood the server */
const PARALLEL = 4;

type Source = 'pep' | 'vcard';

interface Picture {
	hash: string;
	blob: Blob;
}

export interface AvatarHost {
	readonly me: string;
	readonly kv: Kv;
	request(iq: Element): Promise<Element>;
	/** the real jid behind a nickname, to ask the person rather than the room */
	realJid(room: string, nick: string): string | undefined;
	/** a key got another picture, or lost it */
	changed(key: string, hash: string | null): void;
}

/** the hash in the vcard-temp:x:update of a presence: a hash, null for no picture, undefined when not said */
export function photoOf(stanza: Element) {
	const photo = stanza.getChild('x', VCARD_UPDATE)?.getChild('photo');
	if (!photo) return undefined;
	return photo.getText().trim() || null;
}

async function sha1(bytes: Uint8Array) {
	return toHex(new Uint8Array(await crypto.subtle.digest('SHA-1', buffer(bytes))));
}

export class Avatars {
	/** the hash shown for each key, null when it has no picture */
	private readonly hashes = new Map<string, string | null>();
	/** where the picture of each key came from: a pep avatar wins over the photo of a vcard */
	private readonly sources = new Map<string, Source>();
	/** keys asked for on this connection */
	private readonly asked = new Set<string>();
	private running = 0;
	private readonly waiting: Array<() => void> = [];
	private saving: Promise<void> = Promise.resolve();

	constructor(private readonly host: AvatarHost) {}

	hashOf(key: string) {
		return this.hashes.get(key) ?? null;
	}

	/** the pictures of the last session, so READY already has them */
	async restore() {
		const saved = (await this.host.kv.get<Record<string, string | null>>('avatar:hashes')) ?? {};
		await Promise.all(
			Object.entries(saved).map(async ([key, hash]) => {
				if (!hash) {
					this.hashes.set(key, null);
					return;
				}
				const blob = await this.host.kv.get<Blob>(`avatar:data:${hash}`);
				if (!blob) return;
				setLocalMedia(hash, blob);
				this.hashes.set(key, hash);
			}),
		);
	}

	/** fetches the picture of a key once per connection, unless it is known from before */
	want(key: string) {
		if (this.asked.has(key) || this.hashes.has(key)) return;
		this.asked.add(key);
		void this.fetch(key).catch(() => {});
	}

	/**
	 * someone said the hash of their picture, null for none. presence carries the vcard hash and
	 * pep events the pep hash
	 */
	async announce(key: string, hash: string | null, source: Source) {
		if (hash === null) {
			// an empty vcard photo only says there is no vcard picture, there may be a pep avatar
			if (source === 'pep' || this.sources.get(key) === 'vcard') {
				this.sources.delete(key);
				await this.show(key, null);
			} else if (this.sources.get(key) !== 'pep' && !this.asked.has(key)) {
				this.asked.add(key);
				await this.fetch(key, ['pep']).catch(() => {});
			}
			return;
		}
		if (this.hashes.get(key) === hash) return;
		const blob = await this.host.kv.get<Blob>(`avatar:data:${hash}`);
		if (blob) {
			this.sources.set(key, source);
			await this.show(key, {hash, blob});
			return;
		}
		this.asked.add(key);
		await this.fetch(key, [source], hash).catch(() => {});
	}

	private async fetch(key: string, sources: Array<Source> = ['pep', 'vcard'], expected?: string) {
		await this.slot();
		try {
			const target = this.targetOf(key);
			let picture: Picture | null = null;
			for (const source of sources) {
				// oxlint-disable-next-line no-await-in-loop -- the vcard is only asked when there is no pep avatar
				picture = await (source === 'pep' ? this.fromPep(target) : this.fromVcard(target)).catch((error: unknown) => {
					console.debug(`[Avatars] no ${source} avatar for ${target}`, error);
					return null;
				});
				if (picture) {
					this.sources.set(key, source);
					break;
				}
			}
			if (picture) {
				// presence names the vcard hash, so the picture is kept under that hash too
				const hashes = new Set([picture.hash, expected ?? picture.hash]);
				await Promise.all([...hashes].map((hash) => this.host.kv.set(`avatar:data:${hash}`, picture.blob)));
			}
			await this.show(key, picture ? {hash: expected ?? picture.hash, blob: picture.blob} : null);
		} finally {
			this.release();
		}
	}

	private targetOf(key: string) {
		const [room = key, ...rest] = key.split('/');
		if (rest.length === 0) return room;
		return this.host.realJid(room, rest.join('/')) ?? key;
	}

	private async fromPep(jid: string): Promise<Picture | null> {
		if (jid.includes('/')) return null;
		const metadata = await this.items(jid, AVATAR_METADATA);
		const item = metadata?.getChild('item');
		const info = item?.getChild('metadata', AVATAR_METADATA)?.getChild('info');
		const id = info?.attrs.id ?? item?.attrs.id;
		// a picture only offered by url is rare, and fetching it leaks our address
		if (!info || !id || info.attrs.url) return null;
		const data = await this.items(jid, AVATAR_DATA, id);
		const base64 = data?.getChild('item')?.getChildText('data', AVATAR_DATA);
		if (!base64) return null;
		return {hash: id, blob: new Blob([fromBase64(base64)], {type: info.attrs.type ?? 'image/png'})};
	}

	private async items(jid: string, node: string, id?: string) {
		const result = await this.host.request(
			xml(
				'iq',
				{type: 'get', to: jid},
				xml('pubsub', {xmlns: PUBSUB}, xml('items', id ? {node} : {node, max_items: '1'}, id ? xml('item', {id}) : null)),
			),
		);
		return result.getChild('pubsub', PUBSUB)?.getChild('items');
	}

	private async fromVcard(jid: string): Promise<Picture | null> {
		const result = await this.host.request(
			// our own vcard is asked from our server, without an address
			xml('iq', {type: 'get', ...(jid === this.host.me ? {} : {to: jid})}, xml('vCard', {xmlns: VCARD})),
		);
		const photo = result.getChild('vCard', VCARD)?.getChild('PHOTO');
		const base64 = photo?.getChildText('BINVAL');
		if (!base64) return null;
		const bytes = fromBase64(base64);
		return {hash: await sha1(bytes), blob: new Blob([bytes], {type: photo?.getChildText('TYPE') ?? 'image/png'})};
	}

	private async show(key: string, picture: Picture | null) {
		const hash = picture?.hash ?? null;
		if (picture) setLocalMedia(picture.hash, picture.blob);
		const changed = this.hashes.get(key) !== hash;
		this.hashes.set(key, hash);
		await this.save();
		if (changed) this.host.changed(key, hash);
	}

	private save() {
		this.saving = this.saving
			.then(() => this.host.kv.set('avatar:hashes', Object.fromEntries(this.hashes)))
			.catch(() => {});
		return this.saving;
	}

	/** publishes our own picture as a pep avatar, or takes it away with null */
	async publish(picture: Blob | null) {
		if (!picture) {
			await this.host.request(
				xml(
					'iq',
					{type: 'set'},
					xml('pubsub', {xmlns: PUBSUB}, xml('publish', {node: AVATAR_METADATA}, xml('item', {}, xml('metadata', {xmlns: AVATAR_METADATA})))),
				),
			);
			await this.show(this.host.me, null);
			return;
		}
		const bytes = new Uint8Array(await picture.arrayBuffer());
		const hash = await sha1(bytes);
		const bitmap = await createImageBitmap(picture).catch(() => null);
		const publish = (node: string, payload: Element) =>
			this.host.request(
				xml('iq', {type: 'set'}, xml('pubsub', {xmlns: PUBSUB}, xml('publish', {node}, xml('item', {id: hash}, payload)))),
			);
		await publish(AVATAR_DATA, xml('data', {xmlns: AVATAR_DATA}, toBase64(bytes)));
		await publish(
			AVATAR_METADATA,
			xml(
				'metadata',
				{xmlns: AVATAR_METADATA},
				xml('info', {
					id: hash,
					bytes: String(bytes.length),
					type: picture.type || 'image/png',
					...(bitmap ? {width: String(bitmap.width), height: String(bitmap.height)} : {}),
				}),
			),
		);
		bitmap?.close();
		await this.host.kv.set(`avatar:data:${hash}`, picture);
		await this.show(this.host.me, {hash, blob: picture});
	}

	private async slot() {
		if (this.running >= PARALLEL) {
			await new Promise<void>((resolve) => {
				this.waiting.push(resolve);
			});
		}
		this.running++;
	}

	private release() {
		this.running--;
		this.waiting.shift()?.();
	}
}
