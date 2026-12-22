// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {historyStreamOf, openHistoryStream} from './HistoryStream.ts';

test('a stream shows all messages so far, and a retried request shows none of them twice', (t) => {
	t.mock.timers.enable({apis: ['setTimeout']});
	const shown = [];
	const stream = openHistoryStream((messages) => shown.push(messages.map(({id}) => id)));
	const onMessage = historyStreamOf(stream.id);
	onMessage({id: '1'});
	onMessage({id: '2'});
	t.mock.timers.tick(60);
	onMessage({id: '1'});
	onMessage({id: '3'});
	stream.flush();
	assert.deepEqual(shown, [
		['1', '2'],
		['1', '2', '3'],
	]);
});

test('a closed stream shows nothing more', (t) => {
	t.mock.timers.enable({apis: ['setTimeout']});
	const shown = [];
	const stream = openHistoryStream((messages) => shown.push(messages));
	const onMessage = historyStreamOf(stream.id);
	onMessage({id: '1'});
	stream.close();
	t.mock.timers.tick(60);
	stream.flush();
	assert.deepEqual(shown, []);
	assert.equal(historyStreamOf(stream.id), undefined);
	assert.equal(historyStreamOf(null), undefined);
});
