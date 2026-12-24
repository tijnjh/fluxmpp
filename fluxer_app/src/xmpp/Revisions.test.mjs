// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {Revisions, retractionOf} from './Revisions.ts';

const stored = new Map();
const store = () => ({
	set: async (key, value) => void stored.set(key, structuredClone(value)),
	entries: async (prefix) => [...stored].filter(([key]) => key.startsWith(prefix)),
});
const message = (id, author, extra = {}) => ({
	chat: 'room@muc',
	names: [`origin-${id}`],
	roomId: `room-${id}`,
	author,
	wire: {id, channel_id: 'c', content: 'hi', author: {id: 'u'}},
	...extra,
});
const alice = {nick: 'alice', jid: 'alice@host'};
const edit = (by, text, time) => ({by, text, time});
const ids = (messages) => messages.map(({wire}) => wire.id);

test('only the author can edit or delete, also with the same nickname later', async () => {
	stored.clear();
	const revisions = new Revisions(store());
	revisions.remember(message('1', alice));
	for (const other of [{nick: 'eve', jid: 'eve@host'}, {nick: 'alice', jid: 'eve@host'}, {nick: 'eve'}]) {
		assert.deepEqual(await revisions.add('room@muc', 'origin-1', edit(other, 'forged', 5)), []);
		assert.deepEqual(await revisions.add('room@muc', 'room-1', edit(other, null, 5)), []);
	}
	assert.equal(revisions.of('1'), undefined);
	assert.deepEqual(ids(await revisions.add('room@muc', 'origin-1', edit(alice, 'hello', 6))), ['1']);
	assert.equal(revisions.of('1').text, 'hello');
});

test('the newest edit wins in any order, and a deletion is final', async () => {
	stored.clear();
	const revisions = new Revisions(store());
	revisions.remember(message('1', alice));
	await revisions.add('room@muc', 'origin-1', edit(alice, 'second', 20));
	assert.deepEqual(await revisions.add('room@muc', 'origin-1', edit(alice, 'first', 10)), []);
	assert.equal(revisions.of('1').text, 'second');
	// what just happened is newer, also when the clock of this device is behind
	await revisions.add('room@muc', 'origin-1', edit(alice, 'third', 15), true);
	assert.equal(revisions.of('1').text, 'third');
	assert.deepEqual(ids(await revisions.add('room@muc', 'room-1', edit(alice, null, 1))), ['1']);
	await revisions.add('room@muc', 'origin-1', edit(alice, 'back', 99), true);
	assert.equal(revisions.of('1').text, null);
});

test('an edit from before its message was loaded, or before a reload, still applies', async () => {
	stored.clear();
	const first = new Revisions(store());
	await first.add('room@muc', 'origin-1', edit(alice, 'hello', 5));
	const reloaded = new Revisions(store());
	await reloaded.load('room@muc');
	reloaded.remember(message('1', alice));
	assert.equal(reloaded.of('1').text, 'hello');
});

test('a moderator deletes by the id the room gave, which our own message gets with its echo', async () => {
	stored.clear();
	const revisions = new Revisions(store());
	revisions.remember(message('1', alice, {roomId: undefined}));
	await revisions.add('room@muc', 'origin-1', {by: null, text: null, time: 1});
	assert.equal(revisions.of('1'), undefined);
	revisions.echoed('1', 'room-1', 'occupant');
	assert.deepEqual(ids(await revisions.add('room@muc', 'room-1', {by: null, text: null, time: 2})), ['1']);
});

test('both versions of a deletion are read', () => {
	const element = (name, attrs = {}, ...children) => ({
		name,
		attrs,
		getChild: (child, xmlns) => children.find((other) => other.name === child && other.attrs.xmlns === xmlns),
	});
	const current = element('retract', {xmlns: 'urn:xmpp:message-retract:1', id: 'a'});
	assert.deepEqual(retractionOf(element('message', {}, current)), {id: 'a', moderated: false});
	const old = element('retract', {xmlns: 'urn:xmpp:message-retract:0'});
	const fastened = element('apply-to', {xmlns: 'urn:xmpp:fasten:0', id: 'b'}, old);
	assert.deepEqual(retractionOf(element('message', {}, fastened)), {id: 'b', moderated: false});
	assert.equal(retractionOf(element('message')), null);
});
