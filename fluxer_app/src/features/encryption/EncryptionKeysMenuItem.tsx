// SPDX-License-Identifier: AGPL-3.0-or-later

import {
	ENCRYPTION_KEYS_DESCRIPTOR,
	jidWithKeys,
	openEncryptionKeys,
} from '@app/features/encryption/EncryptionKeysUtils';
import {MenuItem} from '@app/features/ui/action_menu/MenuItem';
import type {User} from '@app/features/user/models/User';
import {useLingui} from '@lingui/react/macro';
import {LockKeyIcon} from '@phosphor-icons/react';
import {observer} from 'mobx-react-lite';

export const EncryptionKeysMenuItem = observer(({user, onClose}: {user: User; onClose: () => void}) => {
	const {i18n} = useLingui();
	const jid = jidWithKeys(user.id);
	if (!jid) return null;
	return (
		<MenuItem
			icon={<LockKeyIcon size={16} data-flx="encryption.encryption-keys-menu-item.lock-key-icon" />}
			onClick={() => openEncryptionKeys(jid, onClose)}
			data-flx="encryption.encryption-keys-menu-item.menu-item.open-encryption-keys"
		>
			{i18n._(ENCRYPTION_KEYS_DESCRIPTOR)}
		</MenuItem>
	);
});
