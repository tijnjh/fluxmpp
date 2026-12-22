// SPDX-License-Identifier: AGPL-3.0-or-later

import styles from '@app/features/encryption/Encryption.module.css';
import {Button} from '@app/features/ui/button/Button';
import * as TextCopyCommands from '@app/features/ui/commands/TextCopyCommands';
import {Switch} from '@app/features/ui/components/form/FormSwitch';
import {Tooltip} from '@app/features/ui/tooltip/Tooltip';
import {AccountSecurityRow} from '@app/features/user/components/modals/tabs/account_security_tab/AccountSecurityCard';
import {activeKeys, type DeviceKey} from '@app/xmpp/OmemoKeys';
import {msg} from '@lingui/core/macro';
import {Trans, useLingui} from '@lingui/react/macro';
import {CopyIcon} from '@phosphor-icons/react';
import {clsx} from 'clsx';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useCallback, useEffect, useState} from 'react';

const COPY_FINGERPRINT_DESCRIPTOR = msg({
	message: 'Copy fingerprint',
	comment: 'Button next to the fingerprint of an encryption key.',
});
const ENCRYPT_FOR_KEY_DESCRIPTOR = msg({
	message: 'Encrypt messages for this key',
	comment: 'Accessible name of the switch next to the fingerprint of an encryption key.',
});

/** the keys of someone: null while they load, and 'off' when the encryption does not run */
export function useKeys(jid: string | undefined) {
	const manager = activeKeys.get();
	const [keys, setKeys] = useState<Array<DeviceKey> | 'off' | null>(null);
	const reload = useCallback(async () => {
		if (!manager || !jid) return setKeys('off');
		setKeys(await manager.of(jid).catch((): 'off' => 'off'));
	}, [manager, jid]);
	useEffect(() => void reload(), [reload]);
	const setTrust = async (fingerprint: string, trusted: boolean) => {
		if (!manager || !jid) return;
		setKeys((old) =>
			Array.isArray(old) ? old.map((key) => (key.fingerprint === fingerprint ? {...key, trusted} : key)) : old,
		);
		await manager.setTrust(jid, fingerprint, trusted);
	};
	return {keys, reload, setTrust};
}

interface KeyRowProps {
	fingerprint: string | null;
	detail: React.ReactNode;
	trusted: boolean;
	/** without this, the key has no switch */
	onTrust?: ((trusted: boolean) => void) | undefined;
	children?: React.ReactNode;
}

/** a key by its fingerprint, with a switch that says whether our messages are encrypted for it */
export const KeyRow = observer(({fingerprint, detail, trusted, onTrust, children}: KeyRowProps) => {
	const {i18n} = useLingui();
	return (
		<AccountSecurityRow
			label={
				fingerprint ? (
					<span className={clsx(styles.fingerprint, !trusted && styles.off)} data-flx="encryption.key-row.fingerprint">
						{fingerprint}
					</span>
				) : (
					<Trans>No key</Trans>
				)
			}
			description={detail}
			data-flx="encryption.key-row.account-security-row"
		>
			<div className={styles.actions} data-flx="encryption.key-row.actions">
				{fingerprint && (
					<Tooltip text={i18n._(COPY_FINGERPRINT_DESCRIPTOR)} data-flx="encryption.key-row.tooltip">
						<Button
							variant="secondary"
							small={true}
							square={true}
							icon={<CopyIcon weight="bold" className={styles.icon} data-flx="encryption.key-row.icon" />}
							aria-label={i18n._(COPY_FINGERPRINT_DESCRIPTOR)}
							onClick={() => void TextCopyCommands.copy(i18n, fingerprint)}
							data-flx="encryption.key-row.button"
						/>
					</Tooltip>
				)}
				{children}
				{fingerprint && onTrust && (
					<Switch
						compact={true}
						value={trusted}
						onChange={onTrust}
						ariaLabel={`${i18n._(ENCRYPT_FOR_KEY_DESCRIPTOR)}: ${fingerprint}`}
						data-flx="encryption.key-row.switch.trust"
					/>
				)}
			</div>
		</AccountSecurityRow>
	);
});
