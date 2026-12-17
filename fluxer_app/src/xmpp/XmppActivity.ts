// SPDX-License-Identifier: AGPL-3.0-or-later

import {makeAutoObservable, observableRef} from 'mobx';

/** a task waits this long before it shows, so fast work does not flash the banner */
const SHOW_DELAY_MS = 400;
/** how long a failure stays in the banner */
const FAILURE_MS = 8000;

export interface ActivityTask {
	/** changes the text of the task, for example to show progress */
	update(label: string): void;
	end(): void;
}

/**
 * idle: no session. connecting: the first sign in. online: signed in and set up. offline: the
 * connection dropped and the client reconnects. rejected: the server did not accept the password
 */
export type ConnectionState = 'idle' | 'connecting' | 'online' | 'offline' | 'rejected';

interface Entry {
	id: number;
	label: string;
}

/**
 * the background work of the xmpp session (archive sync, encryption keys, history backup), so the
 * app can show it in a banner at the top
 */
class XmppActivity {
	/** the visible tasks, oldest first */
	tasks: Array<Entry> = [];
	failure: string | null = null;
	connection: ConnectionState = 'idle';
	/** false when the browser says it has no network */
	network = typeof navigator === 'undefined' ? true : navigator.onLine;
	/** the session that the banner is about. other sessions (other accounts) do not change it */
	private owner: object | null = null;
	private next = 0;
	private failureTimer: ReturnType<typeof setTimeout> | undefined;

	constructor() {
		makeAutoObservable<XmppActivity, 'owner' | 'next' | 'failureTimer'>(
			this,
			{tasks: observableRef, owner: false, next: false, failureTimer: false},
			{autoBind: true},
		);
		if (typeof window !== 'undefined') {
			window.addEventListener('online', () => this.setNetwork(true));
			window.addEventListener('offline', () => this.setNetwork(false));
		}
	}

	/** the session that signs in now becomes the one the banner is about */
	attach(session: object) {
		if (this.owner !== session) this.reset();
		this.owner = session;
		this.connection = 'connecting';
	}

	setConnection(session: object, state: ConnectionState) {
		if (this.owner === session) this.connection = state;
	}

	/** at logout or account switch: the work of the old session is not ours to show */
	detach(session: object) {
		if (this.owner !== session) return;
		this.owner = null;
		this.reset();
		this.connection = 'idle';
	}

	/** the text for the banner: the newest task, as it is the most specific */
	get current(): string | null {
		return this.tasks.at(-1)?.label ?? null;
	}

	begin(label: string): ActivityTask {
		const entry: Entry = {id: this.next++, label};
		let shown = false;
		let ended = false;
		const timer = setTimeout(() => {
			if (ended) return;
			shown = true;
			this.show(entry);
		}, SHOW_DELAY_MS);
		return {
			update: (next) => {
				entry.label = next;
				if (shown) this.set(entry.id, next);
			},
			end: () => {
				if (ended) return;
				ended = true;
				clearTimeout(timer);
				if (shown) this.hide(entry.id);
			},
		};
	}

	/** runs `work` as a task. when it fails and `failure` is given, the banner shows that text */
	async track<T>(label: string, work: (task: ActivityTask) => Promise<T>, failure?: string): Promise<T> {
		const task = this.begin(label);
		try {
			return await work(task);
		} catch (error) {
			if (failure) this.fail(failure);
			throw error;
		} finally {
			task.end();
		}
	}

	fail(message: string) {
		this.failure = message;
		clearTimeout(this.failureTimer);
		this.failureTimer = setTimeout(() => this.clearFailure(), FAILURE_MS);
	}

	private reset() {
		clearTimeout(this.failureTimer);
		this.clearFailure();
		for (const entry of this.tasks.slice()) this.hide(entry.id);
	}

	private show(entry: Entry) {
		this.tasks = [...this.tasks, {...entry}];
	}

	private hide(id: number) {
		this.tasks = this.tasks.filter((entry) => entry.id !== id);
	}

	private set(id: number, label: string) {
		this.tasks = this.tasks.map((entry) => (entry.id === id ? {...entry, label} : entry));
	}

	private setNetwork(online: boolean) {
		this.network = online;
	}

	private clearFailure() {
		this.failure = null;
	}
}

export default new XmppActivity();
