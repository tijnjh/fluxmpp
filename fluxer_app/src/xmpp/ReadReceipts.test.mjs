// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {ReadReceipts} from './ReadReceipts.ts';

test('only the latest marker for each reader appears, including after archive replay', () => {
	const receipts = new ReadReceipts();
	receipts.remember('room', 'a', '1');
	receipts.remember('room', 'b', '2');
	receipts.displayed('room', 'a', 'alice', 10);
	receipts.displayed('room', 'a', 'bob', 12);
	receipts.displayed('room', 'a', 'bob', 12);
	assert.deepEqual(receipts.forMessage('1'), ['alice', 'bob']);
	receipts.displayed('room', 'b', 'alice', 20);
	receipts.displayed('room', 'a', 'alice', 11);
	assert.deepEqual(receipts.forMessage('1'), ['bob']);
	assert.deepEqual(receipts.forMessage('2'), ['alice']);
});

test('early markers resolve on room echo without leaking between chats', () => {
	const receipts = new ReadReceipts();
	receipts.displayed('room', 'server-id', 'alice', 10);
	receipts.displayed('room', 'server-id', 'bob', 12);
	receipts.displayed('room', 'next', 'bob', 13);
	receipts.remember('dm', 'server-id', '1');
	receipts.remember('room', 'origin-id', '2');
	assert.deepEqual(receipts.forMessage('1'), []);
	assert.deepEqual(receipts.forMessage('2'), []);
	receipts.remember('room', 'server-id', '2');
	receipts.remember('room', 'next', '3');
	assert.deepEqual(receipts.forMessage('2'), ['alice']);
	assert.deepEqual(receipts.forMessage('3'), ['bob']);
});

test('everyone requires all intended readers, including readers who moved ahead', () => {
	const receipts = new ReadReceipts();
	receipts.remember('room', 'first', '4194304');
	receipts.remember('room', 'next', '8388608');
	assert.equal(receipts.everyone('room', '4194304'), false);
	receipts.setAudience('4194304', ['alice', 'bob']);
	receipts.displayed('room', 'first', 'alice', 1);
	receipts.displayed('room', 'first', 'guest', 1);
	assert.equal(receipts.everyone('room', '4194304'), false);
	receipts.displayed('room', 'next', 'bob', 2);
	assert.equal(receipts.everyone('room', '4194304'), true);
});
