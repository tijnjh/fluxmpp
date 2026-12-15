// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * xmppcord: the fluxer instance this app talks to, running inside the page. fluxer reaches its
 * server through fetch (discovery and the rest api) and a websocket (the gateway). this answers
 * both here, so the fluxer ui runs unchanged on top of whatever feeds this module, which will be
 * xmpp. for now StubBackend feeds it
 */

import {GatewayOpcodes} from '@fluxer/constants/src/GatewayConstants';
import {DM, listMessages, ME, ME_PRIVATE, readyPayload, sendMessage, subscribe} from '@app/xmpp/StubBackend';

const ORIGIN = window.location.origin;
const API = `${ORIGIN}/api`;
const GATEWAY = `${ORIGIN.replace(/^http/, 'ws')}/gateway`;

/** SELF_HOSTED_API_TOPOLOGY_DOCUMENT of fluxer-instance-bootstrap, pointed at this page */
const DISCOVERY = {
	api_code_version: 1,
	endpoints: {
		api: API,
		api_client: API,
		api_public: API,
		gateway: GATEWAY,
		media: `${ORIGIN}/media`,
		static_cdn: ORIGIN,
		marketing: ORIGIN,
		admin: `${ORIGIN}/admin`,
		invite: `${ORIGIN}/invite`,
		gift: `${ORIGIN}/gift`,
		webapp: ORIGIN,
	},
	captcha: {provider: 'none'},
	features: {
		voice_enabled: false,
		stripe_enabled: false,
		self_hosted: true,
		presigned_attachment_uploads: false,
		emails_enabled: false,
	},
	gif: {provider: 'klipy', display_name: 'Klipy', attribution_required: false},
	sso: {enabled: false, enforced: false, display_name: null, button_label: null, redirect_uri: `${ORIGIN}/sso/callback`},
	registration: {mode: 'closed', admin_registration_urls_enabled: false},
	community: {single_community: false, single_community_guild_id: null, direct_messages_disabled: false},
	services: {gif_enabled: false, youtube_enabled: false, bluesky_enabled: false, connection_providers: []},
	limits: {version: 1, traitDefinitions: [], rules: []},
	push: {public_vapid_key: null},
	app_public: {
		branding: {
			product_name: 'xmppcord',
			icon_url: null,
			symbol_url: null,
			logo_url: null,
			wordmark_url: null,
			favicon_url: null,
			theme_color: null,
		},
		setup: {configured: true, admin_url: `${ORIGIN}/admin`},
		legal: {terms_url: null, privacy_url: null},
		registration: {collect_date_of_birth: false},
	},
};

type Handler = (request: Request, match: RegExpMatchArray) => Promise<Response> | Response;

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}});

const TOKEN = 'xmppcord-local';

const routes: Array<[string, RegExp, Handler]> = [
	['GET', /^\/(api\/)?\.well-known\/fluxer$/, () => json(DISCOVERY)],
	['GET', /^\/api\/ip$/, () => json({ip: '127.0.0.1'})],
	// any address and password signs in, until this asks an xmpp server
	['POST', /^\/api\/auth\/login$/, () => json({token: TOKEN, user_id: ME.id, user: ME})],
	['GET', /^\/api\/users\/@me$/, () => json(ME_PRIVATE)],
	['GET', /^\/api\/users\/@me\/channels$/, () => json([DM])],
	[
		'GET',
		/^\/api\/channels\/(\d+)\/messages$/,
		(request, [, channelId = '']) => json(listMessages(channelId, Number(new URL(request.url).searchParams.get('limit')) || 50)),
	],
	[
		'POST',
		/^\/api\/channels\/(\d+)\/messages$/,
		async (request, [, channelId = '']) => {
			const body = (await request.json()) as {content?: string; nonce?: string};
			return json(sendMessage(channelId, body.content ?? '', body.nonce));
		},
	],
	['POST', /^\/api\/channels\/(\d+)\/typing$/, () => new Response(null, {status: 204})],
];

/** the requests nobody answers yet, to see what to build next */
export const unhandled: Array<string> = [];

const nativeFetch = window.fetch.bind(window);

/**
 * the answer of the in page instance to a request, or null when it is not for the instance. the
 * rest client of fluxer calls this too, see performTransport in RestTransport.ts
 */
export function handleLocalRequest(request: Request): Promise<Response> | null {
	const url = new URL(request.url);
	if (url.origin !== ORIGIN || !(url.pathname.startsWith('/api') || url.pathname.startsWith('/.well-known/'))) {
		return null;
	}
	// the rest client puts the api version in the path
	const path = url.pathname.replace(/^\/api\/v\d+\//, '/api/');
	for (const [method, pattern, handler] of routes) {
		const match = path.match(pattern);
		if (match && method === request.method) {
			return Promise.resolve(handler(request, match));
		}
	}
	const line = `${request.method} ${path}`;
	unhandled.push(line);
	console.warn(`[LocalInstance] unhandled ${line}`);
	return Promise.resolve(json({code: 'UNKNOWN_ROUTE', message: `xmppcord has no ${line} yet`}, 404));
}

window.fetch = (input, init) => {
	const request = new Request(input, init);
	return handleLocalRequest(request) ?? nativeFetch(input, init);
};

/** the gateway frames the app sent that nobody handles yet */
export const unhandledOps: Array<number> = [];

/**
 * the fluxer gateway as a websocket the page talks to itself through: HELLO, then READY for an
 * IDENTIFY, heartbeat acks, and a DISPATCH for each event of the backend. frames are plain json
 */
class LocalGatewaySocket extends EventTarget {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSING = 2;
	static readonly CLOSED = 3;
	readonly CONNECTING = 0;
	readonly OPEN = 1;
	readonly CLOSING = 2;
	readonly CLOSED = 3;
	readyState = 0;
	binaryType: BinaryType = 'blob';
	readonly url: string;
	readonly protocol = '';
	readonly extensions = '';
	readonly bufferedAmount = 0;
	onopen: ((event: Event) => void) | null = null;
	onmessage: ((event: MessageEvent) => void) | null = null;
	onclose: ((event: CloseEvent) => void) | null = null;
	onerror: ((event: Event) => void) | null = null;
	private sequence = 0;
	private unsubscribe: (() => void) | null = null;

	constructor(url: string | URL) {
		super();
		this.url = String(url);
		setTimeout(() => {
			this.readyState = 1;
			this.fire(new Event('open'));
			this.deliver({op: GatewayOpcodes.HELLO, d: {heartbeat_interval: 40_000}});
		}, 0);
	}

	private fire(event: Event) {
		this.dispatchEvent(event);
		const handler = (this as unknown as Record<string, ((event: Event) => void) | null>)[`on${event.type}`];
		handler?.call(this, event);
	}

	private deliver(payload: Record<string, unknown>) {
		if (this.readyState !== 1) return;
		const data = JSON.stringify(payload);
		setTimeout(() => this.fire(new MessageEvent('message', {data})), 0);
	}

	private dispatch(event: string, data: unknown) {
		this.sequence += 1;
		this.deliver({op: GatewayOpcodes.DISPATCH, t: event, s: this.sequence, d: data});
	}

	send(raw: string | ArrayBufferLike | Blob | ArrayBufferView) {
		if (typeof raw !== 'string') return;
		const payload = JSON.parse(raw) as {op: number; d: unknown};
		switch (payload.op) {
			case GatewayOpcodes.HEARTBEAT:
				this.deliver({op: GatewayOpcodes.HEARTBEAT_ACK});
				break;
			case GatewayOpcodes.IDENTIFY:
			case GatewayOpcodes.RESUME:
				this.dispatch('READY', readyPayload());
				this.unsubscribe ??= subscribe((event, data) => this.dispatch(event, data));
				break;
			case GatewayOpcodes.PRESENCE_UPDATE:
				break;
			default:
				unhandledOps.push(payload.op);
				console.warn('[LocalInstance] unhandled gateway op', payload);
		}
	}

	close(code = 1000, reason = '') {
		if (this.readyState >= 2) return;
		this.readyState = 3;
		this.unsubscribe?.();
		this.unsubscribe = null;
		this.fire(new CloseEvent('close', {code, reason, wasClean: true}));
	}
}

const NativeWebSocket = window.WebSocket;
const gatewayPath = new URL(GATEWAY).pathname;

window.WebSocket = new Proxy(NativeWebSocket, {
	construct(target, args: [string | URL, (string | Array<string>)?]) {
		const url = new URL(String(args[0]));
		if (url.host === window.location.host && url.pathname === gatewayPath) {
			return new LocalGatewaySocket(url);
		}
		return new target(...args);
	},
});

(window as unknown as {__localInstance: unknown}).__localInstance = {unhandled, unhandledOps};
