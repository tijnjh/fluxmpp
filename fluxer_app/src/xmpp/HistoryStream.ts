// SPDX-License-Identifier: AGPL-3.0-or-later
import type {Message as WireMessage} from '@fluxer/schema/src/domains/message/MessageResponseSchemas';

/** how often the chat gets the new messages. a page that is ready before this shows in one go */
const SHOW_EVERY_MS = 60;

const streams = new Map<string, (message: {id: string}) => void>();

export interface HistoryStream {
	readonly id: string;
	/** shows the messages that still wait for the timer */
	flush(): void;
	close(): void;
}

/**
 * the messages of a history request, given to `show` while the request still runs. a response
 * comes in one piece, but the server runs in this page, so it can hand over each message as soon
 * as it is decrypted. the request takes the id of the stream along. `show` gets all messages so
 * far, oldest first
 */
export function openHistoryStream(show: (messages: Array<WireMessage>) => void): HistoryStream {
	const id = crypto.randomUUID();
	// by id, as a retry of the request gives the same messages again
	const messages = new Map<string, WireMessage>();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const flush = () => {
		if (timer === undefined) return;
		clearTimeout(timer);
		timer = undefined;
		show([...messages.values()]);
	};
	streams.set(id, (message) => {
		messages.set(message.id, message as WireMessage);
		timer ??= setTimeout(flush, SHOW_EVERY_MS);
	});
	return {
		id,
		flush,
		close() {
			streams.delete(id);
			clearTimeout(timer);
			timer = undefined;
		},
	};
}

/** what takes the messages of a request, when the client that made it wants them early */
export function historyStreamOf(id: string | null) {
	return id ? streams.get(id) : undefined;
}
