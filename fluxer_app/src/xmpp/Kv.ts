// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: a key value store of one xmpp account in indexeddb, for what must survive a reload and
 * may hold array buffers: the omemo keys and sessions, and the text of messages we decrypted or
 * sent encrypted, which the archive can only give back as ciphertext
 */

import {getProtectedIndexedDB} from '@app/features/platform/state/ProtectedWebStorage';
import {STORED_NAME} from '@app/xmpp/StoredName';

export interface Kv {
	get<T>(key: string): Promise<T | undefined>;
	set(key: string, value: unknown): Promise<void>;
	delete(key: string): Promise<void>;
	/** every key and value whose key starts with `prefix` */
	entries<T>(prefix: string): Promise<Array<[string, T]>>;
}

const STORE = 'kv';

function request<T>(open: (store: IDBObjectStore) => IDBRequest<T>, database: IDBDatabase, mode: IDBTransactionMode) {
	return new Promise<T>((resolve, reject) => {
		const transaction = database.transaction(STORE, mode);
		const result = open(transaction.objectStore(STORE));
		transaction.addEventListener('complete', () => resolve(result.result));
		transaction.addEventListener('error', () => reject(transaction.error));
		transaction.addEventListener('abort', () => reject(transaction.error));
	});
}

/** the store of a bare jid, in a database of its own */
export function kvOf(jid: string): Kv {
	const opened = new Promise<IDBDatabase>((resolve, reject) => {
		const factory = getProtectedIndexedDB();
		if (!factory) {
			reject(new Error('indexeddb is not available'));
			return;
		}
		const open = factory.open(`${STORED_NAME}:${jid}`, 1);
		open.addEventListener('upgradeneeded', () => open.result.createObjectStore(STORE));
		open.addEventListener('success', () => resolve(open.result));
		open.addEventListener('error', () => reject(open.error));
		open.addEventListener('blocked', () => reject(new Error('indexeddb open was blocked')));
	});
	return {
		async get<T>(key: string) {
			return (await request((store) => store.get(key), await opened, 'readonly')) as T | undefined;
		},
		async set(key, value) {
			await request((store) => store.put(value, key), await opened, 'readwrite');
		},
		async delete(key) {
			await request((store) => store.delete(key), await opened, 'readwrite');
		},
		async entries<T>(prefix: string) {
			const database = await opened;
			// every key that starts with prefix sorts between prefix and prefix followed by the last character
			const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
			return new Promise<Array<[string, T]>>((resolve, reject) => {
				const out: Array<[string, T]> = [];
				const transaction = database.transaction(STORE, 'readonly');
				const cursor = transaction.objectStore(STORE).openCursor(range);
				cursor.addEventListener('success', () => {
					const current = cursor.result;
					if (!current) return;
					out.push([String(current.key), current.value as T]);
					current.continue();
				});
				transaction.addEventListener('complete', () => resolve(out));
				transaction.addEventListener('error', () => reject(transaction.error));
				transaction.addEventListener('abort', () => reject(transaction.error));
			});
		},
	};
}
