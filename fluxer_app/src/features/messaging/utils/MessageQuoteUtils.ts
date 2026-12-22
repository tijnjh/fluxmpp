// SPDX-License-Identifier: AGPL-3.0-or-later

const RECENT_MESSAGES = 8;
const RECENT_MS = 15 * 60 * 1000;

/** if a message is so far back that its quote says when it was sent */
export function quoteNeedsDate(sentAt: number, newerMessages: number, now = Date.now()): boolean {
	return newerMessages >= RECENT_MESSAGES && now - sentAt >= RECENT_MS;
}

/**
 * a message as a quote to type under, in the format of monal: the lines the message quotes itself
 * are left out, the date goes above the quote as normal text, and an empty line ends it. monal has
 * no name in it, here `author` goes before the text. null when nothing is left to quote
 */
export function formatMessageQuote(
	content: string,
	{author, date}: {author?: string; date?: string} = {},
): string | null {
	const own = content
		.split(/\r\n?|\n/)
		.filter((line) => !line.startsWith('>'))
		.join('\n')
		.trim();
	if (!own) return null;
	const quote = `${author ? `${author}: ` : ''}${own}`
		.split('\n')
		.map((line) => `> ${line}\n`)
		.join('');
	return `${date ? `${date}:\n` : ''}${quote}\n`;
}
