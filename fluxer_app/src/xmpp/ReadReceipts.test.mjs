// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {ReadReceipts} from './ReadReceipts.ts';

/** the snowflake of a message that was sent at this time */
const sent = (time, low = 0) => String((BigInt(time) << 22n) + BigInt(low));
const [first, second, third] = [sent(1), sent(2), sent(3)];

test('a reader of a message also read the ones before it, including after archive replay', () => {
	const receipts = new ReadReceipts();
	receipts.remember('room', 'a', first);
	receipts.remember('room', 'b', second);
	receipts.displayed('room', 'a', 'alice', 10);
	receipts.displayed('room', 'a', 'bob', 12);
	receipts.displayed('room', 'a', 'bob', 12);
	assert.deepEqual(receipts.readersOf('room', first), ['alice', 'bob']);
	assert.deepEqual(receipts.readersOf('room', second), []);
	receipts.displayed('room', 'b', 'alice', 20);
	receipts.displayed('room', 'a', 'alice', 11);
	assert.deepEqual(receipts.readersOf('room', first), ['alice', 'bob']);
	assert.deepEqual(receipts.readersOf('room', second), ['alice']);
});

test('early markers resolve on room echo without leaking between chats', () => {
	const receipts = new ReadReceipts();
	receipts.displayed('room', 'server-id', 'alice', 10);
	receipts.displayed('room', 'server-id', 'bob', 12);
	receipts.displayed('room', 'next', 'bob', 13);
	receipts.remember('dm', 'server-id', first);
	receipts.remember('room', 'origin-id', second);
	assert.deepEqual(receipts.readersOf('dm', first), []);
	assert.deepEqual(receipts.readersOf('room', second), []);
	receipts.remember('room', 'server-id', second);
	assert.deepEqual(receipts.readersOf('room', second), ['alice']);
	receipts.remember('room', 'next', third);
	assert.deepEqual(receipts.readersOf('room', second), ['alice', 'bob']);
	assert.deepEqual(receipts.readersOf('room', third), ['bob']);
});

test('a reader stays at the last known message and never goes back', () => {
	const receipts = new ReadReceipts();
	receipts.remember('room', 'a', first);
	receipts.remember('room', 'b', second);
	receipts.displayed('room', 'b', 'bob', 10);
	receipts.displayed('room', 'unknown', 'bob', 11);
	assert.deepEqual(receipts.readersOf('room', second), ['bob']);
	receipts.displayed('room', 'a', 'bob', 12);
	assert.deepEqual(receipts.readersOf('room', second), ['bob']);
	assert.equal(receipts.readAt('room', second), 10);
});

test('of two messages in the same second, the one that is marked last counts', () => {
	const receipts = new ReadReceipts();
	const [one, two] = [sent(1, 9), sent(1, 3)];
	receipts.remember('dm', 'a', one);
	receipts.remember('dm', 'b', two);
	receipts.displayed('dm', 'a', 'bob', 5);
	receipts.displayed('dm', 'b', 'bob', 6);
	assert.deepEqual(receipts.readersOf('dm', two), ['bob']);
	assert.equal(receipts.readAt('dm', two), 6);
});

test('everyone requires all intended readers, including readers who moved ahead', () => {
	const receipts = new ReadReceipts();
	receipts.remember('room', 'first', first);
	receipts.remember('room', 'next', second);
	assert.equal(receipts.everyone('room', first), false);
	receipts.setAudience(first, ['alice', 'bob']);
	receipts.displayed('room', 'first', 'alice', 1);
	receipts.displayed('room', 'first', 'guest', 1);
	assert.equal(receipts.everyone('room', first), false);
	assert.deepEqual(receipts.missingOf('room', first), ['bob']);
	receipts.displayed('room', 'next', 'bob', 2);
	assert.equal(receipts.everyone('room', first), true);
	assert.deepEqual(receipts.missingOf('room', first), []);
});
