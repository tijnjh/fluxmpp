// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {FALLBACK, REPLY, ReplyTargets, replyOf, withoutFallback} from './Replies.ts';

/** as much of an element of @xmpp/xml as is read here, which node cant resolve from this folder */
function xml(name, attrs, ...content) {
	const children = content.filter(Boolean);
	const getChildren = (child, xmlns) =>
		children.filter((element) => element.name === child && (!xmlns || element.attrs.xmlns === xmlns));
	return {name, attrs, children, getChildren, getChild: (child, xmlns) => getChildren(child, xmlns)[0]};
}

const marked = (range, target = REPLY) =>
	xml('message', {}, xml('fallback', {xmlns: FALLBACK, for: target}, range ? xml('body', range) : null));

test('the quote a reply marks as fallback is left out', () => {
	const body = '> anna: hi\n\nhello';
	assert.equal(withoutFallback(marked({start: '0', end: '12'}), body), 'hello');
	// an end before the empty line, as some clients send it
	assert.equal(withoutFallback(marked({start: '0', end: '10'}), body), 'hello');
});

test('positions count code points, not utf-16 units', () => {
	const quote = '> 🎉👩‍👩‍👧 ok\n';
	const stanza = marked({start: '0', end: String(Array.from(quote).length)});
	assert.equal(withoutFallback(stanza, `${quote}yes 🎉`), 'yes 🎉');
});

test('without a usable fallback for replies the body stays', () => {
	const body = '> anna: hi\nhello';
	assert.equal(withoutFallback(xml('message', {}), body), body);
	assert.equal(withoutFallback(marked({start: '0', end: '5'}, 'urn:xmpp:reactions:0'), body), body);
	assert.equal(withoutFallback(marked({start: '0', end: '999'}), body), body);
	assert.equal(withoutFallback(marked({start: '9', end: '2'}), body), body);
	assert.equal(withoutFallback(marked({start: '0', end: 'x'}), body), body);
});

test('a fallback with no positions is all of the body', () => {
	assert.equal(withoutFallback(marked({}), 'all'), '');
	assert.equal(withoutFallback(marked(null), 'all'), '');
});

test('a reply names a message', () => {
	const stanza = xml('message', {}, xml('reply', {xmlns: REPLY, id: 'a', to: 'room@x/anna'}));
	assert.deepEqual(replyOf(stanza), {id: 'a', to: 'room@x/anna'});
	assert.equal(replyOf(xml('message', {})), null);
	assert.equal(replyOf(xml('message', {}, xml('reply', {xmlns: REPLY}))), null);
});

test('a reply waits for the message it names, which goes by each of its ids', () => {
	const targets = new ReplyTargets();
	const reply = {channel: 'c', reply: '2', text: 'yes'};
	targets.wait('a@x', 'attr', reply);
	assert.deepEqual(targets.add('other@x', ['attr'], '9'), []);
	assert.deepEqual(targets.add('a@x', ['origin', 'attr'], '1'), [reply]);
	assert.deepEqual(targets.add('a@x', ['origin', 'attr'], '1'), []);
	assert.equal(targets.find('a@x', 'attr'), '1');
	assert.equal(targets.find('a@x', 'origin'), '1');
	assert.equal(targets.nameOf('1'), 'origin');
	// a room message has no name to reply with until the room gave it one
	targets.add('room@x', [], '5');
	assert.equal(targets.nameOf('5'), undefined);
});
