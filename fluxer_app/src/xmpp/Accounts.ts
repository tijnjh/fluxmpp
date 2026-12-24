// SPDX-License-Identifier: AGPL-3.0-or-later

/*
 * fluxmpp: the xmpp accounts signed in on this device, by the token fluxer holds for each. the
 * credentials stay in local storage so a reload signs in again, as the earlier client kept them
 */

import {getProtectedLocalStorage} from '@app/features/platform/state/ProtectedWebStorage';
import {STORED_NAME} from '@app/xmpp/StoredName';
import {type Account, discoverService, XmppSession} from '@app/xmpp/XmppSession';

const STORAGE_KEY = `${STORED_NAME}:accounts`;
const sessions = new Map<string, XmppSession>();

function loadAccounts(): Record<string, Account> {
	try {
		return (
			(JSON.parse(getProtectedLocalStorage()?.getItem(STORAGE_KEY) ?? 'null') as Record<string, Account> | null) ?? {}
		);
	} catch {
		return {};
	}
}

function saveAccounts(accounts: Record<string, Account>) {
	try {
		getProtectedLocalStorage()?.setItem(STORAGE_KEY, JSON.stringify(accounts));
	} catch {}
}

export class InvalidLoginError extends Error {
	constructor(readonly reason: string) {
		super(reason);
		this.name = 'InvalidLoginError';
	}
}

/** signs in to xmpp and gives fluxer a token for the session */
export async function login(address: string, password: string) {
	const jid = address.trim().toLowerCase();
	const domain = jid.split('@')[1];
	if (!domain) throw new InvalidLoginError('that is not an xmpp address');
	const account: Account = {
		jid,
		password,
		service: await discoverService(domain),
		resource: `fluxmpp.${crypto.randomUUID().slice(0, 8)}`,
	};
	const session = new XmppSession(account);
	try {
		await session.connect();
	} catch (error) {
		await session.disconnect();
		const condition = (error as {condition?: string}).condition;
		throw new InvalidLoginError(
			condition === 'not-authorized' ? 'wrong address or password' : `cant reach ${domain}: ${String(error)}`,
		);
	}
	const token = crypto.randomUUID();
	sessions.set(token, session);
	saveAccounts({...loadAccounts(), [token]: account});
	return {token, session};
}

/** the session of a token, signing in again with its saved credentials after a reload */
export function sessionFor(token: string | null) {
	if (!token) return null;
	let session = sessions.get(token);
	if (!session) {
		const account = loadAccounts()[token];
		if (!account) return null;
		session = new XmppSession(account);
		sessions.set(token, session);
	}
	return session;
}

/** Drop a failed connection while retaining credentials for the next gateway attempt. */
export function discardSession(token: string | null, session: XmppSession) {
	if (!token || sessions.get(token) !== session) return;
	sessions.delete(token);
	void session.disconnect();
}

export async function logout(token: string | null) {
	if (!token) return;
	const session = sessions.get(token);
	await session?.retire();
	await session?.disconnect();
	sessions.delete(token);
	const accounts = loadAccounts();
	delete accounts[token];
	saveAccounts(accounts);
}
