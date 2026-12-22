// SPDX-License-Identifier: AGPL-3.0-or-later

// xmppcord: which messages went over the wire with omemo, for the lock in their heading

import {observable, runInAction} from 'mobx';

const encrypted = observable.map<string, boolean>({}, {deep: false});

export function setEncrypted(message: string, value: boolean) {
	if (encrypted.get(message) !== value) runInAction(() => encrypted.set(message, value));
}

/** nothing for a message that is still on its way out */
export const isEncrypted = (message: string): boolean | undefined => encrypted.get(message);

/** whether one of two messages is encrypted and the other is not */
export function encryptionDiffers(one: string, other: string) {
	const [first, second] = [isEncrypted(one), isEncrypted(other)];
	return first !== undefined && second !== undefined && first !== second;
}
