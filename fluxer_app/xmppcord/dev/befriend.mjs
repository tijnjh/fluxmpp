// makes alice@localhost and bob@localhost contacts of each other, with subscriptions both ways
import {client, xml} from '@xmpp/client';

async function connect(username) {
	const xmpp = client({
		service: 'ws://localhost:5280/xmpp-websocket',
		domain: 'localhost',
		username,
		password: 'password',
		resource: 'setup',
	});
	xmpp.on('error', (error) => console.error(username, error.message));
	xmpp.on('stanza', (stanza) => {
		// accept every subscription request
		if (stanza.is('presence') && stanza.attrs.type === 'subscribe') {
			xmpp.send(xml('presence', {to: stanza.attrs.from, type: 'subscribed'}));
		}
	});
	await xmpp.start();
	await xmpp.send(xml('presence'));
	return xmpp;
}

const alice = await connect('alice');
const bob = await connect('bob');
for (const [me, other, name] of [
	[alice, 'bob@localhost', 'Bob'],
	[bob, 'alice@localhost', 'Alice'],
]) {
	await me.iqCaller.request(
		xml('iq', {type: 'set'}, xml('query', {xmlns: 'jabber:iq:roster'}, xml('item', {jid: other, name}))),
	);
	await me.send(xml('presence', {to: other, type: 'subscribe'}));
}
await new Promise((resolve) => setTimeout(resolve, 1500));
for (const [me, who] of [
	[alice, 'alice'],
	[bob, 'bob'],
]) {
	const roster = await me.iqCaller.request(xml('iq', {type: 'get'}, xml('query', {xmlns: 'jabber:iq:roster'})));
	const items = roster.getChild('query').getChildren('item');
	console.log(who, items.map((item) => `${item.attrs.jid}:${item.attrs.subscription}`).join(', '));
	await me.stop();
}
