// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {TrustRequests} from './TrustRequests.ts';

const room = 'room@muc.x';
const nobody = () => false;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function setup(kept = new Map()) {
	const introduced = [];
	const sent = [];
	const host = {print: 'aaaa', introduced, sent};
	const requests = new TrustRequests(
		{get: async (key) => kept.get(key), set: async (key, value) => void kept.set(key, value)},
		{fingerprint: () => host.print, introduce: async (jid) => void introduced.push(jid)},
	);
	const send = async (text) => void sent.push(text);
	return Object.assign(host, {
		requests,
		missed: (jid, after, chat = room) => requests.missed(chat, jid, jid.split('@')[0], Date.now() + after),
		ask: (blocked = nobody) => requests.ask(room, blocked, send),
	});
}

test('their app gets our key first, and only then we ask', async () => {
	const t = setup();
	await t.missed('anna@x', 0);
	// was on its way already
	await t.missed('anna@x', 1000);
	await t.ask();
	assert.deepEqual(t.introduced, ['anna@x']);
	assert.equal(t.sent.length, 0);
	await t.missed('anna@x', MINUTE);
	await t.ask();
	assert.equal(t.sent.length, 1);
	assert.match(t.sent[0], /^anna: .*\naaaa\n/s);
});

test('several people are asked in one message, and only once', async () => {
	const kept = new Map();
	const t = setup(kept);
	for (const after of [0, MINUTE]) for (const jid of ['anna@x', 'bob@x']) await t.missed(jid, after);
	await t.ask();
	assert.equal(t.sent.length, 1);
	assert.match(t.sent[0], /^anna, bob: /);
	// also after a reload
	const reloaded = setup(kept);
	await reloaded.missed('anna@x', DAY);
	await reloaded.ask();
	assert.equal(reloaded.sent.length, 0);
	assert.equal(reloaded.introduced.length, 0);
});

test('it starts over after a week, and with a new key of ours', async () => {
	const t = setup();
	await t.missed('anna@x', 0);
	await t.missed('anna@x', 8 * DAY);
	assert.equal(t.introduced.length, 2);
	t.print = 'bbbb';
	await t.missed('anna@x', MINUTE);
	assert.equal(t.introduced.length, 3);
});

test('nobody is asked who is blocked or whose messages can be read by now', async () => {
	const t = setup();
	for (const after of [0, MINUTE]) for (const jid of ['anna@x', 'bob@x']) await t.missed(jid, after);
	t.requests.readable('anna@x');
	await t.ask((jid) => jid === 'bob@x');
	assert.equal(t.sent.length, 0);
});

test('a request that did not go out is tried again', async () => {
	const t = setup();
	await t.missed('anna@x', 0);
	await t.missed('anna@x', MINUTE);
	await assert.rejects(t.requests.ask(room, nobody, () => Promise.reject(new Error('offline'))));
	await t.missed('anna@x', MINUTE);
	await t.ask();
	assert.equal(t.sent.length, 1);
});
