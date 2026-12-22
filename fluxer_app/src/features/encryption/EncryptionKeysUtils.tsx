// SPDX-License-Identifier: AGPL-3.0-or-later

import {EncryptionKeysModal} from '@app/features/encryption/EncryptionKeysModal';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {modal} from '@app/features/ui/commands/ModalCommands';
import type {MenuItemType} from '@app/features/ui/menu_bottom_sheet/MenuBottomSheet';
import {jidOfUser} from '@app/xmpp/Ids';
import {activeKeys} from '@app/xmpp/OmemoKeys';
import type {I18n} from '@lingui/core';
import {msg} from '@lingui/core/macro';
import {LockKeyIcon} from '@phosphor-icons/react';

export const ENCRYPTION_KEYS_DESCRIPTOR = msg({
	message: 'Encryption keys',
	comment: 'Menu item of a person, and the title of the dialog it opens with the OMEMO keys of that person.',
});

/** the address of someone whose keys can be shown. a room can hide the address of its people */
export function jidWithKeys(userId: string): string | undefined {
	const keys = activeKeys.get();
	const jid = jidOfUser(userId);
	return keys && jid && jid !== keys.me && !jid.includes('/') ? jid : undefined;
}

export function openEncryptionKeys(jid: string, onClose: () => void) {
	ModalCommands.pushAfterBottomSheetClose(
		onClose,
		modal(() => (
			<EncryptionKeysModal
				jid={jid}
				data-flx="encryption.encryption-keys-utils.open-encryption-keys.encryption-keys-modal"
			/>
		)),
	);
}

/** the menu item for the menus that are made of data. empty when there are no keys to show */
export function encryptionKeysItems(i18n: I18n, userId: string, onClose: () => void): Array<MenuItemType> {
	const jid = jidWithKeys(userId);
	if (!jid) return [];
	return [
		{
			icon: <LockKeyIcon size={20} data-flx="encryption.encryption-keys-utils.encryption-keys-items.lock-key-icon" />,
			label: i18n._(ENCRYPTION_KEYS_DESCRIPTOR),
			onClick: () => openEncryptionKeys(jid, onClose),
		},
	];
}
