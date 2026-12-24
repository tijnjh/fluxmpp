// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: pictures that only live in this page. fluxer asks its media server for an avatar by
 * its hash, but xmpp avatars come over the xmpp connection, so they are kept here as blob urls and
 * getMediaURL in AvatarUtils.ts asks this first. the media proxy of fluxer is skipped for urls
 * that are not on its media server, see MediaProxyUtils.ts
 */

import {getProtectedLocalStorage} from '@app/features/platform/state/ProtectedWebStorage';
import {STORED_NAME} from '@app/xmpp/StoredName';

// on window, as the app is more than one bundle and each may carry its own copy of this module
const shared = window as unknown as {__fluxmppMedia?: Map<string, string>};
shared.__fluxmppMedia ??= new Map();
const urls = shared.__fluxmppMedia;

/** the blob url of a picture by its hash, or undefined when it is not one of ours */
export function localMediaUrl(hash: string) {
	return urls.get(hash);
}

export function setLocalMedia(hash: string, blob: Blob) {
	if (!urls.has(hash)) urls.set(hash, URL.createObjectURL(blob));
	return urls.get(hash)!;
}

/** whether fluxer may add its media proxy options to a url: only for its own media server */
export function isFluxerMedia(url: string) {
	if (!/^https?:/.test(url)) return false;
	try {
		return new URL(url).origin === window.location.origin;
	} catch {
		return false;
	}
}

/**
 * puts the saved pictures of every account here before fluxer starts: it first draws from its own
 * cache of the last session, and a picture missing then is not asked for again
 */
export async function preloadLocalMedia() {
	const {kvOf} = await import('@app/xmpp/Kv');
	let jids: Array<string> = [];
	try {
		const accounts = JSON.parse(getProtectedLocalStorage()?.getItem(`${STORED_NAME}:accounts`) ?? '{}') as Record<string, {jid: string}>;
		jids = [...new Set(Object.values(accounts).map((account) => account.jid))];
	} catch {}
	await Promise.all(
		jids.map(async (jid) => {
			const kv = kvOf(jid);
			const hashes = (await kv.get<Record<string, string | null>>('avatar:hashes')) ?? {};
			await Promise.all(
				[...new Set(Object.values(hashes))].map(async (hash) => {
					if (!hash) return;
					const blob = await kv.get<Blob>(`avatar:data:${hash}`);
					if (blob) setLocalMedia(hash, blob);
				}),
			);
		}),
	);
}
