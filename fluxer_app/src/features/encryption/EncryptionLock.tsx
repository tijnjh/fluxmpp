// SPDX-License-Identifier: AGPL-3.0-or-later

import styles from '@app/features/encryption/EncryptionLock.module.css';
import {Tooltip} from '@app/features/ui/tooltip/Tooltip';
import {isEncrypted} from '@app/xmpp/MessageEncryption';
import {msg} from '@lingui/core/macro';
import {useLingui} from '@lingui/react/macro';
import {LockKeyIcon} from '@phosphor-icons/react';
import {observer} from 'mobx-react-lite';

const ENCRYPTED_DESCRIPTOR = msg({
	message: 'End-to-end encrypted',
	comment: 'Tooltip of the small lock next to the time of a message.',
});

/** the lock in the heading of an encrypted message */
export const EncryptionLock = observer(({messageId}: {messageId: string}) => {
	const {i18n} = useLingui();
	if (!isEncrypted(messageId)) return null;
	const label = i18n._(ENCRYPTED_DESCRIPTOR);
	return (
		<Tooltip text={label} data-flx="encryption.encryption-lock.tooltip">
			<span className={styles.lock} role="img" aria-label={label} data-flx="encryption.encryption-lock.lock">
				<LockKeyIcon weight="fill" className={styles.icon} data-flx="encryption.encryption-lock.lock-key-icon" />
			</span>
		</Tooltip>
	);
});
