// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {Interactions} from './Interactions.ts';

const wire = {id: '1', channel_id: '2', content: 'hello', author: {id: '3'}, timestamp: '2026-01-01'};
test('room echoes resolve replies by server ID and stay in the same channel', () => {
	const state = new Interactions();
	state.remember(wire, 'room/nick', 'origin');
	state.roomEcho('1', 'server');
	assert.equal(state.target('2', '1').id, 'server');
	assert.equal(state.reply('2', 'server').referenced_message.content, 'hello');
	assert.deepEqual(state.reply('other', 'server'), {});
	assert.throws(() => state.target('other', '1'));
});
test('archive replay, duplicate echoes and removal preserve other senders and emoji', () => {
	const state = new Interactions();
	const events = [];
	const emit = (event) => events.push(event);
	const update = (id, names, time) => state.replace('2', 'origin', {id}, new Set(names), time, emit);
	update('4', ['👍'], 1);
	state.remember(wire, 'peer', 'origin');
	update('3', ['👍', '🎉'], 2);
	update('3', ['👍', '🎉'], 3);
	assert.equal(state.summary('2', 'origin', '3')[0].count, 2);
	update('3', ['🎉'], 4);
	update('3', ['👍'], 1);
	assert.deepEqual(state.users('2', '1', '👍'), [{id: '4'}]);
	assert.deepEqual([...state.names('2', 'origin', '3')], ['🎉']);
	update('3', [], 5);
	assert.equal(state.summary('2', 'origin', '3')[0].me, false);
	assert.deepEqual(events, [
		'MESSAGE_REACTION_ADD',
		'MESSAGE_REACTION_ADD',
		'MESSAGE_REACTION_REMOVE',
		'MESSAGE_REACTION_REMOVE',
	]);
});
