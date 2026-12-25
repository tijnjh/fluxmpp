// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {ReadPositions} from './ReadPositions.ts';

const jid = 'anna@x';
/** a snowflake of a moment, as they order */
const at = (time) => String(BigInt(time) << 22n);
const theirs = {own: false, mention: true};

function positions(kept = new Map()) {
	const store = {
		set: async (key, value) => void kept.set(key, structuredClone(value)),
		entries: async (prefix) => [...kept].filter(([key]) => key.startsWith(prefix)),
	};
	return new ReadPositions(store);
}

function receive(read, time, ids = {server: `s${time}`, ref: `r${time}`}) {
	const moved = read.identify(jid, at(time), ids);
	read.seen(jid, at(time), theirs);
	return moved;
}

test('reading publishes the stanza-id of the newest message read, once', async () => {
	const read = positions();
	receive(read, 1);
	receive(read, 2);
	receive(read, 3);
	assert.equal(read.mentions(jid), 3);
	assert.deepEqual(read.read(jid, at(2), false), {message: at(2), server: 's2'});
	assert.equal(read.mentions(jid), 1);
	read.published(jid, at(2));
	assert.equal(read.read(jid, at(2), false), null);
	// never backwards
	assert.equal(read.read(jid, at(1), false), null);
	assert.deepEqual(read.states(), [{jid, read: at(2), mentions: 1}]);
	await read.save();
});

test('what was read survives a reload', async () => {
	const kept = new Map();
	const before = positions(kept);
	receive(before, 1);
	receive(before, 2);
	before.read(jid, at(1), false);
	await before.save();
	const read = positions(kept);
	await read.load();
	assert.equal(read.newest(jid), at(2));
	assert.deepEqual(read.states(), [{jid, read: at(1), mentions: 1}]);
});

test('a message that came in before a reload is not counted again', async () => {
	const kept = new Map();
	const before = positions(kept);
	assert.equal(before.seen(jid, at(1), theirs), false);
	await before.save();
	const read = positions(kept);
	await read.load();
	assert.equal(read.seen(jid, at(1), theirs), true);
	assert.equal(read.seen(jid, at(2), theirs), false);
	assert.equal(read.mentions(jid), 2);
	await read.save();
});

test('another client read further, and never back', async () => {
	const read = positions();
	receive(read, 1);
	receive(read, 2);
	assert.equal(read.displayed(jid, {server: 's2'}), at(2));
	assert.equal(read.mentions(jid), 0);
	assert.equal(read.displayed(jid, {server: 's1'}), null);
	assert.equal(read.displayed(jid, {ref: 'r1'}), null);
	// the server has it, so it is not published again
	assert.equal(read.read(jid, at(2), false), null);
	await read.save();
});

test('another client can be ahead of what is loaded here', async () => {
	const read = positions();
	assert.equal(read.displayed(jid, {server: 's5'}), null);
	// a marker for an older message does not take the place of it
	assert.equal(read.displayed(jid, {ref: 'r1'}), null);
	assert.equal(receive(read, 1), at(1));
	assert.equal(receive(read, 5), at(5));
	assert.equal(read.mentions(jid), 0);
	await read.save();
});

test('what we write ourselves is read, and marking as unread stays', async () => {
	const read = positions();
	receive(read, 1);
	read.identify(jid, at(2), {ref: 'mine'});
	read.seen(jid, at(2), {own: true, mention: false});
	assert.deepEqual(read.states(), [{jid, read: at(2), mentions: 0}]);
	assert.equal(read.read(jid, at(1), true), null);
	// the marker we sent before comes back from the room or the archive
	assert.equal(read.displayed(jid, {ref: 'mine'}), null);
	assert.deepEqual(read.states(), [{jid, read: at(1), mentions: 0}]);
	await read.save();
});
