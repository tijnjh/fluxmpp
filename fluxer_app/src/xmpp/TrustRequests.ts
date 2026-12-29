// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: what we do about people whose app leaves this browser out of its encrypted messages. their
 * app may not know the key of this browser yet, so it first gets the key in a message that nobody
 * sees. when their messages still come without a key for us after that, the app waits until its owner
 * trusts our key, so we ask for that in the chat
 */

import type {Kv} from './Kv';

/** what someone sent this soon after they got our key may have been on its way already */
const GRACE_MS = 30_000;
/** nobody gets our key or a request more often than this */
const REPEAT_MS = 7 * 24 * 60 * 60 * 1000;

interface Attempt {
	/** the key it was about. a new key of ours starts over */
	fingerprint: string;
	/** when their app got our key */
	introduced: number;
	/** when we asked them to trust it */
	asked?: number;
}

interface Host {
	/** the fingerprint of our key, or null while omemo does not run */
	fingerprint(): string | null;
	/** makes new sessions with the devices of someone, which gives them our key */
	introduce(jid: string): Promise<void>;
}

/** what to do about a message of `time` that had no key for us */
export function nextStep(attempt: Attempt | undefined, fingerprint: string, time: number) {
	if (!attempt || attempt.fingerprint !== fingerprint || time - attempt.introduced > REPEAT_MS) return 'introduce';
	return attempt.asked === undefined && time - attempt.introduced > GRACE_MS ? 'ask' : null;
}

export function trustRequestText(names: Array<string>, fingerprint: string) {
	const to = names.length ? `${names.join(', ')}: ` : '';
	return `${to}i can't read your messages here, because your app does not encrypt them for my key. please open the encryption (OMEMO) settings of your app and trust my key:\n${fingerprint}\n(sent automatically by fluxmpp)`;
}

export class TrustRequests {
	/** by chat, the people to ask there and what they are called in it */
	private readonly waiting = new Map<string, Map<string, string>>();
	private readonly kv: Pick<Kv, 'get' | 'set'>;
	private readonly host: Host;

	constructor(kv: Pick<Kv, 'get' | 'set'>, host: Host) {
		this.kv = kv;
		this.host = host;
	}

	/** someone sent a message to a chat without a key for this browser */
	async missed(chat: string, jid: string, name: string, time: number) {
		const fingerprint = this.host.fingerprint();
		if (!fingerprint) return;
		const step = nextStep(await this.attempt(jid), fingerprint, time);
		if (step === 'introduce') {
			this.readable(jid);
			await this.keep(jid, {fingerprint, introduced: Date.now()});
			// not awaited: it waits for the messages that are being read now
			void this.host.introduce(jid).catch((error: unknown) => {
				console.warn('[TrustRequests] could not give our key to', jid, error);
			});
		} else if (step === 'ask') {
			const people = this.waiting.get(chat) ?? new Map<string, string>();
			this.waiting.set(chat, people.set(jid, name));
		}
	}

	/** a message of someone came with a key for us, so there is nothing to ask */
	readable(jid: string) {
		for (const people of this.waiting.values()) people.delete(jid);
	}

	/** asks everyone who waits in a chat, in one message */
	async ask(chat: string, blocked: (jid: string) => boolean, send: (text: string) => Promise<unknown>) {
		const fingerprint = this.host.fingerprint();
		const people = [...(this.waiting.get(chat) ?? [])].filter(([jid]) => !blocked(jid));
		if (!fingerprint || !people.length) return;
		this.waiting.delete(chat);
		const jids = people.map(([jid]) => jid);
		// kept before it goes out, so a message that comes in meanwhile does not ask again
		for (const jid of jids) this.readable(jid);
		await this.mark(jids, Date.now());
		try {
			await send(trustRequestText(people.map(([, name]) => name).filter(Boolean), fingerprint));
		} catch (error) {
			await this.mark(jids, undefined);
			throw error;
		}
	}

	private async mark(jids: Array<string>, asked: number | undefined) {
		for (const jid of jids) {
			// oxlint-disable-next-line no-await-in-loop -- a few people
			const {asked: _, ...attempt} = (await this.attempt(jid)) ?? {fingerprint: '', introduced: 0};
			// oxlint-disable-next-line no-await-in-loop
			await this.keep(jid, asked === undefined ? attempt : {...attempt, asked});
		}
	}

	private attempt(jid: string) {
		return this.kv.get<Attempt>(`omemo:trust-request:${jid}`);
	}

	private keep(jid: string, attempt: Attempt) {
		return this.kv.set(`omemo:trust-request:${jid}`, attempt);
	}
}
