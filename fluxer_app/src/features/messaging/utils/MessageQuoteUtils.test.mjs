// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {formatMessageQuote, quoteNeedsDate} from './MessageQuoteUtils.ts';

test('a quote ends with an empty line', () => {
	assert.equal(formatMessageQuote('hello'), '> hello\n\n');
	assert.equal(formatMessageQuote('one\r\n\r\ntwo'), '> one\n> \n> two\n\n');
});

test('a quote of an answer has only the answer', () => {
	assert.equal(formatMessageQuote('> first\n> > older\n\nanswer'), '> answer\n\n');
	assert.equal(formatMessageQuote('> first\n\nyes\n\n> second\n\nno\n'), '> yes\n> \n> \n> no\n\n');
	assert.equal(formatMessageQuote('> only a quote\n'), null);
});

test('the name goes before the text on the first line', () => {
	assert.equal(formatMessageQuote('> older\n\none\ntwo', {author: 'bob'}), '> bob: one\n> two\n\n');
	assert.equal(formatMessageQuote('> only a quote', {author: 'bob'}), null);
	assert.equal(
		formatMessageQuote('hello', {author: 'bob', date: 'Today at 2:12 PM'}),
		'Today at 2:12 PM:\n> bob: hello\n\n',
	);
});

test('the date goes above the quote', () => {
	assert.equal(formatMessageQuote('hello', {date: 'Yesterday at 2:12 PM'}), 'Yesterday at 2:12 PM:\n> hello\n\n');
});

test('only a message that is both old and far back gets a date', () => {
	const minute = 60_000;
	assert.equal(quoteNeedsDate(0, 8, 15 * minute), true);
	assert.equal(quoteNeedsDate(0, 7, 60 * minute), false);
	assert.equal(quoteNeedsDate(0, 100, 14 * minute), false);
});
