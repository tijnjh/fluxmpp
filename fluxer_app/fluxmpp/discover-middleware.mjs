// SPDX-License-Identifier: AGPL-3.0-or-later

// fluxmpp: GET /__fluxmpp/discover?domain=example.org gives {url} with the websocket of that
// xmpp server (xep-0156). it runs in the dev server, because most xmpp servers publish host-meta
// without cors headers. ported from discover.functions.ts of the earlier client

const WEBSOCKET = 'urn:xmpp:alt-connections:websocket';
const DOMAIN = /^[a-z0-9.-]+\.[a-z]{2,}$/i;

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

export const fluxmppDiscoverMiddleware = {
	name: 'fluxmpp-discover',
	path: '/__fluxmpp/discover',
	middleware: async (request, response) => {
		const domain = new URL(request.url, 'http://localhost').searchParams.get('domain') ?? '';
		response.setHeader('content-type', 'application/json');
		// a prosody on this machine, for debugging: it serves its websocket over plain http on 5280
		if (domain === 'localhost') {
			response.end(JSON.stringify({url: 'ws://localhost:5280/xmpp-websocket'}));
			return;
		}
		if (!DOMAIN.test(domain)) {
			response.statusCode = 400;
			response.end(JSON.stringify({url: null}));
			return;
		}
		response.end(JSON.stringify({url: await hostMeta(domain.toLowerCase())}));
	},
};
