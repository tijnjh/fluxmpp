// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: the fluxer instance this app talks to, running inside the page. fluxer reaches its
 * server through fetch (discovery and the rest api) and a websocket (the gateway). this answers
 * both here, so the fluxer ui runs unchanged on top of whatever feeds this module, which will be
 * xmpp: each token fluxer holds is a signed in xmpp session, see Accounts.ts
 */

import {activeReceipts, showReceipts} from './ReadReceipts';
import type {ReadStateAckRequestEntry} from '@app/features/read_state/state/read_states/shared';
import {discardSession, InvalidLoginError, login, logout, sessionFor} from '@app/xmpp/Accounts';
import {historyStreamOf} from '@app/xmpp/HistoryStream';
import {jidOfGuild} from '@app/xmpp/Ids';
import {KeysOffError} from '@app/xmpp/Omemo';
import {activeKeys, showKeys} from '@app/xmpp/OmemoKeys';
import type {XmppSession} from '@app/xmpp/XmppSession';
import {GatewayCloseCodes, GatewayOpcodes} from '@fluxer/constants/src/GatewayConstants';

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
		// names have no number behind them
		tag_style: 'none',
	},
	gif: {provider: 'klipy', display_name: 'Klipy', attribution_required: false},
	sso: {
		enabled: false,
		enforced: false,
		display_name: null,
		button_label: null,
		redirect_uri: `${ORIGIN}/sso/callback`,
	},
	registration: {mode: 'closed', admin_registration_urls_enabled: false},
	community: {
		single_community: false,
		single_community_guild_id: null,
		direct_messages_disabled: false,
		// contacts can not be added, removed or blocked here yet, and there is no chat with yourself
		friends_disabled: true,
		personal_notes_enabled: false,
	},
	services: {gif_enabled: false, youtube_enabled: false, bluesky_enabled: false, connection_providers: []},
	limits: {version: 1, traitDefinitions: [], rules: []},
	push: {public_vapid_key: null},
	app_public: {
		branding: {
			product_name: 'fluxmpp',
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

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const sendFailureOf = (error: unknown, code: string) => (error instanceof KeysOffError ? 'ENCRYPTION_KEYS_OFF' : code);

/** what fluxer posts to send a message */
type SendPayload = {content?: string; nonce?: string; message_reference?: {message_id?: string; type?: number}};

/** the message a new one replies to. type 1 is a forward, which is not one */
const answeredBy = ({message_reference: reference}: SendPayload) =>
	reference?.type === 1 ? undefined : reference?.message_id;

/** a form error fluxer shows under the field it names */
const formError = (path: string, message: string) =>
	json({code: 'INVALID_FORM_BODY', message, errors: [{path, code: 'INVALID_FORM_BODY', message}]}, 400);

const unknownInvite = () => json({code: 'UNKNOWN_INVITE', message: 'there is no room at that address'}, 404);

/** the session a request is signed in as, from the token fluxer sends as its authorization */
const sessionOf = (request: Request) => sessionFor(request.headers.get('authorization'));

/** a route that needs a signed in, connected session */
const authed =
	(
		handler: (session: XmppSession, request: Request, match: RegExpMatchArray) => Promise<Response> | Response,
	): Handler =>
	async (request, match) => {
		const session = sessionOf(request);
		if (!session) return json({code: 'UNAUTHORIZED', message: '401: Unauthorized'}, 401);
		await session.connect();
		return handler(session, request, match);
	};

const routes: Array<[string, RegExp, Handler]> = [
	[
		'POST',
		/^\/api\/read-states\/ack$/,
		authed(async (session, request) => {
			const {read_states: entries} = (await request.json()) as {read_states: ReadStateAckRequestEntry[]};
			const {default: Relationships} = await import('@app/features/relationship/state/Relationships');
			const blocked = (id: string) => Relationships.isBlocked(id);
			await Promise.all(
				entries.map((entry) => session.acknowledge(entry.channel_id, entry.message_id, entry.manual === true, blocked)),
			);
			return json({
				read_states: entries.map((entry) => ({
					id: entry.channel_id,
					last_message_id: entry.message_id,
					mention_count: entry.mention_count ?? 0,
				})),
			});
		}),
	],

	...['PUT', 'DELETE', 'GET'].map((method): [string, RegExp, Handler] => [
		method,
		method === 'GET'
			? /^\/api\/channels\/(\d+)\/messages\/(\d+)\/reactions\/([^/]+)\/users$/
			: /^\/api\/channels\/(\d+)\/messages\/(\d+)\/reactions\/([^/]+)\/(?:@|%40)me$/,
		authed(async (session, _request, [, channel = '', message = '', encoded = '']) => {
			try {
				const name = decodeURIComponent(encoded);
				if (method === 'GET')
					return json({items: session.interactions.users(channel, message, name), has_more: false, next_after: null});
				if (/:\d+$/.test(name)) throw new Error('XMPP reactions require Unicode emoji');
				await session.react(channel, message, name, method === 'PUT');
				return new Response(null, {status: 204});
			} catch (error) {
				return json({code: 'REACTION_FAILED', message: reasonOf(error)}, 400);
			}
		}),
	]),

	['GET', /^\/(api\/)?\.well-known\/fluxer$/, () => json(DISCOVERY)],
	['GET', /^\/api\/ip$/, () => json({ip: '127.0.0.1'})],
	[
		'POST',
		/^\/api\/auth\/login$/,
		async (request) => {
			// the login form asks for an email, which here is the jid
			const body = (await request.json()) as {email?: string; login?: string; password?: string};
			const field = body.email === undefined ? 'login' : 'email';
			try {
				const {token, session} = await login(body.email ?? body.login ?? '', body.password ?? '');
				const user = session.userOf(session.me);
				return json({token, user_id: user.id, user});
			} catch (error) {
				if (!(error instanceof InvalidLoginError)) throw error;
				return json(
					{
						code: 'INVALID_FORM_BODY',
						message: error.reason,
						errors: [{path: field, code: 'INVALID_EMAIL_OR_PASSWORD', message: error.reason}],
					},
					400,
				);
			}
		},
	],
	[
		'POST',
		/^\/api\/auth\/logout$/,
		async (request) => {
			await logout(request.headers.get('authorization'));
			return new Response(null, {status: 204});
		},
	],
	['GET', /^\/api\/users\/@me$/, authed((session) => json(session.privateUser()))],
	[
		'PATCH',
		/^\/api\/users\/@me$/,
		authed(async (session, request) => {
			// the profile picture, as a data url, or null to take it away. the rest is not ours to change
			const body = (await request.json()) as {avatar?: string | null};
			if (body.avatar !== undefined) {
				try {
					await session.avatars.publish(body.avatar ? await (await fetch(body.avatar)).blob() : null);
				} catch (error) {
					return formError('avatar', reasonOf(error));
				}
			}
			return json(session.privateUser());
		}),
	],
	[
		'GET',
		/^\/api\/users\/@me\/settings$/,
		authed(async (session) => {
			await session.settings.load();
			return json(session.settings.wire());
		}),
	],
	[
		'PATCH',
		/^\/api\/users\/@me\/settings$/,
		authed(async (session, request) =>
			json(await session.settings.change((await request.json()) as Record<string, unknown>)),
		),
	],
	[
		'PATCH',
		/^\/api\/users\/@me\/guilds\/(\d+|(?:@|%40)me)\/settings$/,
		authed(async (session, request, [, id = '']) =>
			json(await session.settings.changeRoom(decodeURIComponent(id), (await request.json()) as Record<string, unknown>)),
		),
	],
	[
		'GET',
		/^\/api\/users\/(\d+)\/profile$/,
		authed((session, request, [, userId = '']) => {
			const profile = session.rooms.profileOf(userId, new URL(request.url).searchParams.get('guild_id'));
			return profile ? json(profile) : json({code: 'UNKNOWN_USER', message: 'this person is not known here'}, 404);
		}),
	],
	[
		'GET',
		/^\/api\/channels\/(\d+)\/messages$/,
		authed(async (session, request, [, channelId = '']) => {
			const query = new URL(request.url).searchParams;
			const page = {
				before: query.get('before'),
				after: query.get('after'),
				around: query.get('around'),
				limit: Number(query.get('limit')) || 50,
			};
			return json(await session.listMessages(channelId, page, historyStreamOf(query.get('stream'))));
		}),
	],
	[
		'POST',
		/^\/api\/channels\/(\d+)\/messages$/,
		authed(async (session, request, [, channelId = '']) => {
			// files come as multipart: the message in payload_json and each file as files[n]
			if (request.headers.get('content-type')?.includes('multipart/form-data')) {
				const form = await request.formData();
				const payload = JSON.parse(String(form.get('payload_json') ?? '{}')) as SendPayload;
				const files = [...form.entries()].flatMap(([name, value]) =>
					name.startsWith('files[') && value instanceof File ? [value] : [],
				);
				try {
					const {content = '', nonce} = payload;
					return json(await session.sendFiles(channelId, files, content, nonce, answeredBy(payload)));
				} catch (error) {
					return json({code: sendFailureOf(error, 'FILE_UPLOAD_FAILED'), message: reasonOf(error)}, 400);
				}
			}
			const body = (await request.json()) as SendPayload;
			try {
				return json(await session.sendMessage(channelId, body.content ?? '', body.nonce, answeredBy(body)));
			} catch (error) {
				return json({code: sendFailureOf(error, 'MESSAGE_SEND_FAILED'), message: reasonOf(error)}, 400);
			}
		}),
	],
	[
		'PATCH',
		/^\/api\/channels\/(\d+)\/messages\/(\d+)$/,
		authed(async (session, request, [, channelId = '', messageId = '']) => {
			const {content} = (await request.json()) as {content?: string | null};
			try {
				if (!content?.trim()) throw new Error('a message can not be empty, delete it instead');
				return json(await session.editMessage(channelId, messageId, content));
			} catch (error) {
				return json({code: sendFailureOf(error, 'MESSAGE_EDIT_FAILED'), message: reasonOf(error)}, 400);
			}
		}),
	],
	[
		'DELETE',
		/^\/api\/channels\/(\d+)\/messages\/(\d+)$/,
		authed(async (session, _request, [, channelId = '', messageId = '']) => {
			try {
				await session.deleteMessage(channelId, messageId);
				return new Response(null, {status: 204});
			} catch (error) {
				return json({code: 'MESSAGE_DELETE_FAILED', message: reasonOf(error)}, 400);
			}
		}),
	],
	// a room is a community: making one makes a room, its address is its invite, leaving leaves it
	[
		'POST',
		/^\/api\/guilds$/,
		authed(async (session, request) => {
			const body = (await request.json()) as {name?: string};
			try {
				const room = await session.rooms.create(body.name?.trim() || 'room');
				return json(session.rooms.guildOf(room).properties);
			} catch (error) {
				return formError('name', reasonOf(error));
			}
		}),
	],
	[
		'GET',
		/^\/api\/invites\/([^/]+)$/,
		authed(async (session, _request, [, code = '']) => {
			const invite = await session.rooms.invite(code);
			return invite ? json(invite.wire) : unknownInvite();
		}),
	],
	[
		'POST',
		/^\/api\/invites\/([^/]+)$/,
		authed(async (session, _request, [, code = '']) => {
			const invite = await session.rooms.invite(code);
			if (!invite) return unknownInvite();
			try {
				await session.rooms.joinAndBookmark(invite.jid, invite.wire.guild.name);
			} catch (error) {
				return formError('code', reasonOf(error));
			}
			return json(invite.wire);
		}),
	],
	[
		'DELETE',
		/^\/api\/users\/@me\/guilds\/(\d+)$/,
		authed(async (session, _request, [, guildId = '']) => {
			const jid = jidOfGuild(guildId);
			if (jid) await session.rooms.leave(jid);
			return new Response(null, {status: 204});
		}),
	],
	[
		'POST',
		/^\/api\/channels\/(\d+)\/typing$/,
		authed(async (session, _request, [, channelId = '']) => {
			await session.sendTyping(channelId);
			return new Response(null, {status: 204});
		}),
	],
];

/** the requests nobody answers yet, to see what to build next */
export const unhandled: Array<string> = [];
/** the last requests to the instance, for debugging */
export const requests: Array<string> = [];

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
	requests.push(`${request.method} ${path}${url.search}`);
	if (requests.length > 200) requests.shift();
	for (const [method, pattern, handler] of routes) {
		const match = path.match(pattern);
		if (match && method === request.method) {
			return Promise.resolve(handler(request, match));
		}
	}
	const line = `${request.method} ${path}`;
	unhandled.push(line);
	console.warn(`[LocalInstance] unhandled ${line}`);
	return Promise.resolve(json({code: 'UNKNOWN_ROUTE', message: `fluxmpp has no ${line} yet`}, 404));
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
	private session: XmppSession | null = null;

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
				void this.identify((payload.d as {token?: string}).token ?? null);
				break;
			case GatewayOpcodes.PRESENCE_UPDATE:
				break;
			case GatewayOpcodes.LAZY_REQUEST: {
				const {subscriptions} = (payload.d ?? {}) as {subscriptions?: Parameters<XmppSession['rooms']['subscribe']>[0]};
				if (subscriptions) this.session?.rooms.subscribe(subscriptions);
				break;
			}
			default:
				unhandledOps.push(payload.op);
				console.warn('[LocalInstance] unhandled gateway op', payload);
		}
	}

	/** READY once the xmpp session of the token is online, retrying transport failures without invalidating the token */
	private async identify(token: string | null) {
		const session = sessionFor(token);
		if (!session) {
			this.close(GatewayCloseCodes.AUTHENTICATION_FAILED, 'Authentication failed');
			return;
		}
		try {
			await Promise.all([session.connect(), session.settings.load()]);
		} catch (error) {
			console.warn('[LocalInstance] xmpp did not come online', error);
			discardSession(token, session);
			if (error instanceof Error && 'condition' in error && error.condition === 'not-authorized') {
				this.close(GatewayCloseCodes.AUTHENTICATION_FAILED, 'Authentication failed');
			} else {
				this.close(1011, 'XMPP connection failed');
			}
			return;
		}
		if (this.readyState !== 1) return;
		this.session = session;
		showReceipts(session.receipts);
		showKeys(session.keys);
		this.dispatch('READY', session.readyPayload());
		this.unsubscribe ??= session.subscribe((event, data) => this.dispatch(event, data));
	}

	close(code = 1000, reason = '') {
		if (this.readyState >= 2) return;
		this.readyState = 3;
		if (this.session?.receipts === activeReceipts.get()) showReceipts(null);
		if (this.session?.keys === activeKeys.get()) showKeys(null);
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

(window as unknown as {__localInstance: unknown}).__localInstance = {unhandled, unhandledOps, requests};
