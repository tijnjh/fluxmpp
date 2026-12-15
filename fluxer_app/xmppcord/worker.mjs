// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * xmppcord: the worker in front of the built app. static assets are served as they are, this
 * answers the rest: the websocket lookup of discover-middleware.mjs (xep-0156), which most xmpp
 * servers publish without cors headers, and the app shell for every route of the app, the auth
 * shell for the routes fluxer_app_proxy serves it on
 */

const WEBSOCKET = 'urn:xmpp:alt-connections:websocket';
const DOMAIN = /^[a-z0-9.-]+\.[a-z]{2,}$/i;
const AUTH_ROOTS = ['/login', '/register', '/forgot', '/reset', '/verify', '/authorize-ip', '/wasntme'];
const AUTH_CODE_ROOTS = ['/invite/', '/gift/', '/theme/'];

async function hostMeta(domain) {
	const signal = AbortSignal.timeout(5000);
	try {
		const response = await fetch(`https://${domain}/.well-known/host-meta.json`, {signal});
		if (response.ok) {
			const json = await response.json();
			const link = json?.links?.find((entry) => entry?.rel === WEBSOCKET)?.href;
			if (typeof link === 'string') return link;
		}
	} catch {}
	try {
		const response = await fetch(`https://${domain}/.well-known/host-meta`, {signal});
		if (!response.ok) return null;
		const text = await response.text();
		for (const [link] of text.matchAll(/<Link\b[^>]*>/gi)) {
			if (link.includes(WEBSOCKET)) return /href=["']([^"']+)["']/i.exec(link)?.[1] ?? null;
		}
	} catch {}
	return null;
}

async function discover(url) {
	const domain = url.searchParams.get('domain') ?? '';
	if (!DOMAIN.test(domain)) {
		return Response.json({url: null}, {status: 400});
	}
	return Response.json({url: await hostMeta(domain.toLowerCase())});
}

function isAuthPath(path) {
	const trimmed = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
	if (AUTH_ROOTS.some((root) => trimmed === root || trimmed.startsWith(`${root}/`))) return true;
	return AUTH_CODE_ROOTS.some((root) => {
		if (!trimmed.startsWith(root)) return false;
		const [code, tail = ''] = trimmed.slice(root.length).split('/');
		return code !== '' && (tail === '' || tail === 'login');
	});
}

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		if (url.pathname === '/__xmppcord/discover') return discover(url);
		// the in page instance answers these, a request that reaches the worker has no answer here
		if (url.pathname.startsWith('/api/') || url.pathname === '/gateway') {
			return Response.json({code: 'NOT_FOUND', message: '404: Not Found'}, {status: 404});
		}
		if (request.method !== 'GET' && request.method !== 'HEAD') {
			return new Response(null, {status: 405});
		}
		const shell = isAuthPath(url.pathname) ? '/auth-index.html' : '/index.html';
		return env.ASSETS.fetch(new URL(shell, url));
	},
};
