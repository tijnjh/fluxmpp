// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {addressing, hasName} from './Names.ts';

const names = ['Romeo', 'juliet@xmppserver'];

test('a message to a person has the name with a comma at the start, and only the name further on', () => {
	assert.equal(addressing('Romeo', true), 'Romeo, ');
	assert.equal(addressing('Romeo', false), 'Romeo ');
});

test('a name counts as a word on its own, in any case', () => {
	for (const text of [
		'Romeo',
		'Romeo: does this work?',
		'Romeo:does this work?',
		'Romeo, hi',
		'does this work, romeo?',
		'does this work,Romeo?',
		'@Romeo',
		'> Romeo: a quote\nyes',
		'nRomeo, no: Romeo',
		'my address is juliet@xmppserver',
	]) {
		assert.ok(hasName(text, names), text);
	}
});

test('a name does not count in a word, in a link, or in a longer name', () => {
	for (const text of [
		'',
		'RomeoDoes this work?',
		'nRomeo',
		"'Romeo",
		'/Romeo',
		'Romeo_',
		'romeo2',
		'https://romeo.tld message',
		'https://test.tld/where-is-romeo',
	]) {
		assert.ok(!hasName(text, names), text);
	}
});

test('a name can have signs that mean something in a pattern, and an empty name is in no message', () => {
	assert.ok(hasName('hi b.o(b', ['b.o(b']));
	assert.ok(!hasName('hi bxo(b', ['b.o(b']));
	assert.ok(hasName('salut Élodie', ['élodie']));
	assert.ok(!hasName('hi', ['']));
});
