// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: files in messages. every xmpp client sends a file as a message that is only its link,
 * uploaded with http upload (xep-0363), and in an encrypted chat as an aesgcm:// link whose key is
 * in the fragment (xep-0454). such a message becomes a fluxer message with an attachment, which
 * fluxer shows from its url: the link itself, or a blob url of the decrypted file. ported from
 * media.ts and sendFile of the earlier client
 */

import {buffer, concat, fromHex, toHex} from '@app/xmpp/Bytes';
import type {Kv} from '@app/xmpp/Kv';
import {xml} from '@xmpp/client';
import type {Element} from '@xmpp/xml';

const NS = {
	upload: 'urn:xmpp:http:upload:0',
	discoInfo: 'http://jabber.org/protocol/disco#info',
	discoItems: 'http://jabber.org/protocol/disco#items',
	form: 'jabber:x:data',
	oob: 'jabber:x:oob',
};

type Kind = 'image' | 'video' | 'audio' | 'file';

const EXTENSIONS: Record<Kind, Array<string>> = {
	image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'heif', 'bmp', 'svg'],
	video: ['mp4', 'm4v', 'mov', 'webm', 'mkv', '3gp', 'ogv'],
	audio: ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba'],
	file: [],
};

const MIME: Record<string, string> = {
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	png: 'image/png',
	gif: 'image/gif',
	webp: 'image/webp',
	avif: 'image/avif',
	heic: 'image/heic',
	bmp: 'image/bmp',
	svg: 'image/svg+xml',
	mp4: 'video/mp4',
	m4v: 'video/mp4',
	mov: 'video/quicktime',
	webm: 'video/webm',
	mkv: 'video/x-matroska',
	'3gp': 'video/3gpp',
	ogv: 'video/ogg',
	mp3: 'audio/mpeg',
	m4a: 'audio/mp4',
	aac: 'audio/aac',
	ogg: 'audio/ogg',
	oga: 'audio/ogg',
	opus: 'audio/ogg',
	wav: 'audio/wav',
	flac: 'audio/flac',
	weba: 'audio/webm',
	pdf: 'application/pdf',
	txt: 'text/plain',
};

/** decrypted files bigger than this are not kept for the next reload */
const CACHE_LIMIT = 25 * 1024 * 1024;

function extension(name: string) {
	return name.replace(/[?#].*/, '').split('.').pop()?.toLowerCase() ?? '';
}

function fileName(url: string) {
	try {
		return decodeURIComponent(new URL(url.replace(/^aesgcm:/, 'https:')).pathname.split('/').pop() || 'file');
	} catch {
		return 'file';
	}
}

function kindOf(name: string, mime = ''): Kind {
	const top = mime.split('/')[0];
	if (top === 'image' || top === 'video' || top === 'audio') return top;
	const ext = extension(name);
	for (const kind of ['image', 'video', 'audio'] as const) {
		if (EXTENSIONS[kind].includes(ext)) return kind;
	}
	return 'file';
}

const mimeOf = (name: string) => MIME[extension(name)] ?? 'application/octet-stream';

/** a body that is only a link to a file, the way every client sends media */
function isMediaUrl(text: string) {
	if (/\s/.test(text)) return false;
	if (text.startsWith('aesgcm://')) return true;
	return /^https?:\/\/\S+$/.test(text) && kindOf(text) !== 'file';
}

/** the file link of a message: its body, when the body is only that link */
export function mediaUrlOf(stanza: Element, body: string) {
	const trimmed = body.trim();
	const oob = stanza.getChild('x', NS.oob)?.getChildText('url');
	return (oob && oob === trimmed) || isMediaUrl(trimmed) ? trimmed : null;
}

/** the http address of an aesgcm link. a local test server has no tls, so it stays http */
function httpUrl(url: string) {
	const address = url.replace(/^aesgcm:/, 'https:');
	const host = new URL(address).hostname;
	return host === 'localhost' || host.endsWith('.localhost') ? address.replace(/^https:/, 'http:') : address;
}

async function encryptFile(file: Blob) {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const key = crypto.getRandomValues(new Uint8Array(32));
	const cryptoKey = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
	const sealed = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, cryptoKey, await file.arrayBuffer());
	return {data: new Blob([sealed]), fragment: toHex(concat(iv, key))};
}

async function decryptUrl(url: string) {
	const [address = '', fragment = ''] = url.split('#');
	const response = await fetch(httpUrl(address));
	if (!response.ok) throw new Error(`download failed: ${response.status}`);
	const secret = fromHex(fragment);
	// 12 byte ivs are the norm, a few old clients used 16
	const iv = secret.slice(0, secret.length - 32);
	const key = secret.slice(-32);
	const cryptoKey = await crypto.subtle.importKey('raw', buffer(key), 'AES-GCM', false, ['decrypt']);
	const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: buffer(iv)}, cryptoKey, await response.arrayBuffer());
	return new Blob([plain], {type: mimeOf(address)});
}

/** the pixel size of an image or video, so fluxer can make room for it before it loads */
function measure(src: string, kind: Kind): Promise<{width: number; height: number} | null> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(null), 8000);
		const done = (size: {width: number; height: number} | null) => {
			clearTimeout(timer);
			resolve(size && size.width > 0 && size.height > 0 ? size : null);
		};
		if (kind === 'image') {
			const image = new Image();
			image.addEventListener('load', () => done({width: image.naturalWidth, height: image.naturalHeight}));
			image.addEventListener('error', () => done(null));
			image.src = src;
		} else if (kind === 'video') {
			const video = document.createElement('video');
			video.preload = 'metadata';
			video.muted = true;
			video.addEventListener('loadedmetadata', () => done({width: video.videoWidth, height: video.videoHeight}));
			video.addEventListener('error', () => done(null));
			video.src = src;
		} else {
			done(null);
		}
	});
}

export interface MediaHost {
	readonly me: string;
	readonly kv: Kv;
	request(iq: Element, timeout?: number): Promise<Element>;
}

interface Known {
	width?: number;
	height?: number;
	size?: number;
}

export class Media {
	/** blob urls of files we sent or decrypted, by their link */
	private readonly blobs = new Map<string, string>();
	private service: Promise<{jid: string; max: number} | null> | null = null;

	constructor(private readonly host: MediaHost) {}

	/** a file link as the attachment of a fluxer message */
	async attachment(url: string, id: string) {
		const filename = fileName(url);
		const contentType = mimeOf(filename);
		const kind = kindOf(filename, contentType);
		const known = (await this.host.kv.get<Known>(`media:${url}`)) ?? {};
		let src = url;
		if (url.startsWith('aesgcm://')) {
			src = await this.decrypted(url, known);
		}
		if (kind === 'image' || kind === 'video') {
			if (known.width === undefined) {
				const size = await measure(src, kind);
				if (size) {
					Object.assign(known, size);
					await this.host.kv.set(`media:${url}`, known);
				}
			}
		}
		return {
			id,
			filename,
			content_type: contentType,
			size: known.size ?? 0,
			url: src,
			proxy_url: src,
			width: known.width ?? null,
			height: known.height ?? null,
			flags: 0,
		};
	}

	/** the blob url of an encrypted file, downloaded once and kept for the next reload when small */
	private async decrypted(url: string, known: Known) {
		const ready = this.blobs.get(url);
		if (ready) return ready;
		let blob = await this.host.kv.get<Blob>(`media:data:${url}`);
		if (!blob) {
			blob = await decryptUrl(url);
			if (blob.size <= CACHE_LIMIT) await this.host.kv.set(`media:data:${url}`, blob);
		}
		known.size = blob.size;
		const local = URL.createObjectURL(blob);
		this.blobs.set(url, local);
		return local;
	}

	/**
	 * uploads a file to the upload service of our server, encrypted when asked. gives the link to
	 * send and the attachment to show, from the file we already have
	 */
	async upload(file: File, encrypt: boolean, id: string) {
		this.service ??= this.findService();
		const service = await this.service;
		if (!service) throw new Error('your server has no file upload');
		const name = file.name || `pasted.${file.type.split('/')[1] ?? 'bin'}`;
		const {data, fragment} = encrypt ? await encryptFile(file) : {data: file, fragment: null};
		if (data.size > service.max) throw new Error('this file is too big for your server');
		const type = encrypt ? 'application/octet-stream' : file.type || 'application/octet-stream';
		const slot = await this.host.request(
			xml('iq', {type: 'get', to: service.jid}, xml('request', {xmlns: NS.upload, filename: name, size: String(data.size), 'content-type': type})),
			30_000,
		);
		const slotElement = slot.getChild('slot', NS.upload);
		const put = slotElement?.getChild('put');
		const get = slotElement?.getChild('get')?.attrs.url;
		if (!put?.attrs.url || !get) throw new Error('your server gave no upload slot');
		const headers: Record<string, string> = {'Content-Type': type};
		for (const header of put.getChildren('header')) {
			const headerName = header.attrs.name ?? '';
			if (['authorization', 'cookie', 'expires'].includes(headerName.toLowerCase())) headers[headerName] = header.getText();
		}
		const response = await fetch(put.attrs.url, {method: 'PUT', headers, body: data});
		if (!response.ok) throw new Error(`upload failed: ${response.status}`);

		const url = fragment ? `${get.replace(/^https?:/, 'aesgcm:')}#${fragment}` : get;
		const local = URL.createObjectURL(file);
		this.blobs.set(url, local);
		const kind = kindOf(name, file.type);
		const size = kind === 'image' || kind === 'video' ? await measure(local, kind) : null;
		const known: Known = {size: file.size, ...size};
		await this.host.kv.set(`media:${url}`, known);
		// our own encrypted file needs no download to show again
		if (fragment && file.size <= CACHE_LIMIT) await this.host.kv.set(`media:data:${url}`, file);
		const attachment = {
			id,
			filename: name,
			content_type: file.type || mimeOf(name),
			size: file.size,
			// an encrypted file only has an address in this browser
			url: fragment ? local : url,
			proxy_url: local,
			width: known.width ?? null,
			height: known.height ?? null,
			flags: 0,
		};
		return {url, oob: fragment ? null : url, attachment};
	}

	/** the http upload service of our server: the server itself or one of its services */
	private async findService() {
		const domain = this.host.me.split('@')[1] ?? this.host.me;
		const supports = async (jid: string) => {
			const info = await this.host.request(xml('iq', {type: 'get', to: jid}, xml('query', {xmlns: NS.discoInfo})));
			const query = info.getChild('query', NS.discoInfo);
			if (!query?.getChildren('feature').some((feature) => feature.attrs.var === NS.upload)) return null;
			const max = query
				.getChildren('x', NS.form)
				.flatMap((form) => form.getChildren('field'))
				.find((field) => field.attrs.var === 'max-file-size')
				?.getChildText('value');
			return {jid, max: max ? Number(max) : Number.POSITIVE_INFINITY};
		};
		const items = await this.host.request(xml('iq', {type: 'get', to: domain}, xml('query', {xmlns: NS.discoItems})));
		const candidates = [
			domain,
			...(items.getChild('query', NS.discoItems)?.getChildren('item') ?? []).flatMap((item) => (item.attrs.jid ? [item.attrs.jid] : [])),
		];
		const found = await Promise.all(candidates.map((jid) => supports(jid).catch(() => null)));
		return found.find((service) => service !== null) ?? null;
	}
}
