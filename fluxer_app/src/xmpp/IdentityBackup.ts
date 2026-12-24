// SPDX-License-Identifier: AGPL-3.0-or-later

// fluxmpp: a backup of the omemo identity key in a private pep node of the account, so that each
// new browser uses the same identity key (and fingerprint) and contacts dont have to trust a new key.
// each browser still makes its own device id and sessions, because two browsers cant share one ratchet.
// the key that encrypts the backup comes from the xmpp password, so a new login needs no extra step.
// the node also keeps when each browser of ours was last seen, so that old browsers leave the device list

import {buffer, fromBase64, toBase64} from '@app/xmpp/Bytes';
import {STORED_NAME} from '@app/xmpp/StoredName';
import type {KeyPairType} from '@privacyresearch/libsignal-protocol-typescript';
import {xml} from '@xmpp/client';
import type {Element} from '@xmpp/xml';

export const BACKUP_NS = `urn:${STORED_NAME}:omemo-identity:0`;
const PUBSUB = 'http://jabber.org/protocol/pubsub';
const ITERATIONS = 310_000;

export interface Backup {
	salt: string;
	iv: string;
	data: string;
	/** device id → when that browser last started, in ms */
	devices: Record<string, number>;
}

interface BackupTransport {
	me: () => string;
	request: (iq: Element) => Promise<Element>;
}

export async function fetchBackup(transport: BackupTransport): Promise<Backup | null> {
	let result: Element;
	try {
		result = await transport.request(
			xml(
				'iq',
				{type: 'get', to: transport.me()},
				xml('pubsub', {xmlns: PUBSUB}, xml('items', {node: BACKUP_NS, max_items: 1})),
			),
		);
	} catch (error) {
		// the node does not exist before the first backup
		if ((error as {condition?: string}).condition === 'item-not-found') {
			return null;
		}
		throw error;
	}
	const backup = result.getChild('pubsub', PUBSUB)?.getChild('items')?.getChild('item')?.getChild('backup', BACKUP_NS);
	const data = backup?.getChildText('data');
	if (!backup?.attrs.salt || !backup.attrs.iv || !data) {
		return null;
	}
	const devices: Record<string, number> = {};
	for (const device of backup.getChildren('device')) {
		const seen = Number(device.attrs.seen);
		if (device.attrs.id && Number.isFinite(seen)) {
			devices[device.attrs.id] = seen;
		}
	}
	return {salt: backup.attrs.salt, iv: backup.attrs.iv, data, devices};
}

export async function publishBackup(transport: BackupTransport, backup: Backup) {
	const field = (name: string, value: string) => xml('field', {var: name}, xml('value', {}, value));
	await transport.request(
		xml(
			'iq',
			{type: 'set'},
			xml(
				'pubsub',
				{xmlns: PUBSUB},
				xml(
					'publish',
					{node: BACKUP_NS},
					xml(
						'item',
						{id: 'current'},
						xml(
							'backup',
							{xmlns: BACKUP_NS, salt: backup.salt, iv: backup.iv},
							xml('data', {}, backup.data),
							Object.entries(backup.devices).map(([id, seen]) => xml('device', {id, seen: String(seen)})),
						),
					),
				),
				// only our own account can read the node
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
					),
				),
			),
		),
	);
}

async function keyOf(password: string, salt: Uint8Array) {
	const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
		'deriveKey',
	]);
	return crypto.subtle.deriveKey(
		{name: 'PBKDF2', hash: 'SHA-256', salt: buffer(salt), iterations: ITERATIONS},
		material,
		{name: 'AES-GCM', length: 256},
		false,
		['encrypt', 'decrypt'],
	);
}

/** encrypts an identity key pair with a key from the password */
export async function sealIdentity(password: string, identity: KeyPairType) {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const plain = new TextEncoder().encode(
		JSON.stringify({pub: toBase64(identity.pubKey), priv: toBase64(identity.privKey)}),
	);
	const data = await crypto.subtle.encrypt(
		{name: 'AES-GCM', iv: buffer(iv)},
		await keyOf(password, salt),
		buffer(plain),
	);
	return {salt: toBase64(salt), iv: toBase64(iv), data: toBase64(data)};
}

/** decrypts the identity key pair of a backup. it throws when the password is not the one that sealed it */
export async function openIdentity(password: string, backup: Backup): Promise<KeyPairType> {
	const plain = await crypto.subtle.decrypt(
		{name: 'AES-GCM', iv: buffer(fromBase64(backup.iv))},
		await keyOf(password, fromBase64(backup.salt)),
		buffer(fromBase64(backup.data)),
	);
	const {pub, priv} = JSON.parse(new TextDecoder().decode(plain)) as {pub: string; priv: string};
	return {pubKey: buffer(fromBase64(pub)), privKey: buffer(fromBase64(priv))};
}
