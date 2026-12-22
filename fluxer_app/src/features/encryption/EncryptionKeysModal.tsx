// SPDX-License-Identifier: AGPL-3.0-or-later

import * as Modal from '@app/features/app/components/dialogs/Modal';
import {StatusSlate} from '@app/features/app/components/dialogs/shared/StatusSlate';
import styles from '@app/features/encryption/Encryption.module.css';
import {KeyRow, useKeys} from '@app/features/encryption/KeyRow';
import {personOf} from '@app/features/encryption/Person';
import {Button} from '@app/features/ui/button/Button';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import * as ToastCommands from '@app/features/ui/commands/ToastCommands';
import {Spinner} from '@app/features/ui/components/Spinner';
import {AccountSecurityCard} from '@app/features/user/components/modals/tabs/account_security_tab/AccountSecurityCard';
import {activeKeys, type DeviceKey} from '@app/xmpp/OmemoKeys';
import {msg} from '@lingui/core/macro';
import {Trans, useLingui} from '@lingui/react/macro';
import {LockKeyOpenIcon} from '@phosphor-icons/react';
import {observer} from 'mobx-react-lite';
import {useState} from 'react';

const RESET_DONE_DESCRIPTOR = msg({
	message: 'Encryption with {name} is reset',
	comment: 'Toast after the OMEMO sessions with a person were made again. {name} is the name of that person.',
});
const RESET_FAILED_DESCRIPTOR = msg({
	message: 'Could not reach the devices of {name}. Try again later.',
	comment: 'Toast when the OMEMO sessions with a person could not be made again. {name} is the name of that person.',
});

/** the devices by their key, as all browsers of one account can use the same key */
function byFingerprint(keys: Array<DeviceKey>) {
	const groups = new Map<string, {key: DeviceKey; devices: Array<number>}>();
	for (const key of keys) {
		const id = key.fingerprint ?? String(key.device);
		const group = groups.get(id) ?? {key, devices: []};
		group.devices.push(key.device);
		groups.set(id, group);
	}
	return [...groups.entries()];
}

const Devices = ({ids}: {ids: Array<number>}) => {
	const list = ids.join(', ');
	return ids.length === 1 ? <Trans>Device {list}</Trans> : <Trans>Devices {list}</Trans>;
};

/** the omemo keys of one person: compare them, turn them off, or reset the sessions */
export const EncryptionKeysModal = observer(({jid}: {jid: string}) => {
	const {i18n} = useLingui();
	const {keys, reload, setTrust} = useKeys(jid);
	const [resetting, setResetting] = useState(false);
	const {name} = personOf(jid);
	const has = Array.isArray(keys) && keys.length > 0;

	const reset = async () => {
		setResetting(true);
		try {
			await activeKeys.get()?.reset(jid);
			ToastCommands.createToast({type: 'success', children: i18n._(RESET_DONE_DESCRIPTOR, {name})});
			await reload();
		} catch (error) {
			console.warn('[EncryptionKeysModal] could not reset the keys', error);
			ToastCommands.createToast({type: 'error', children: i18n._(RESET_FAILED_DESCRIPTOR, {name})});
		} finally {
			setResetting(false);
		}
	};

	return (
		<Modal.Root size="small" centered data-flx="encryption.encryption-keys-modal.modal-root">
			<Modal.Header
				title={<Trans>Encryption keys of {name}</Trans>}
				data-flx="encryption.encryption-keys-modal.modal-header"
			/>
			<Modal.Content data-flx="encryption.encryption-keys-modal.modal-content">
				<Modal.ContentLayout data-flx="encryption.encryption-keys-modal.modal-content-layout">
					{keys === null && (
						<div className={styles.loading} data-flx="encryption.encryption-keys-modal.loading">
							<Spinner data-flx="encryption.encryption-keys-modal.spinner" />
						</div>
					)}
					{keys === 'off' && <EncryptionOff data-flx="encryption.encryption-keys-modal.encryption-off" />}
					{Array.isArray(keys) && !has && (
						<StatusSlate
							Icon={LockKeyOpenIcon}
							title={<Trans>No encryption keys</Trans>}
							description={
								<Trans>{name} does not use an app with OMEMO, so your messages to them are not encrypted.</Trans>
							}
							data-flx="encryption.encryption-keys-modal.status-slate"
						/>
					)}
					{has && (
						<>
							<Modal.Description data-flx="encryption.encryption-keys-modal.modal-description">
								<Trans>
									Compare each key with the one that {name} sees in their app. A key that is off cannot read your new
									messages.
								</Trans>
							</Modal.Description>
							<AccountSecurityCard aria-label={name} data-flx="encryption.encryption-keys-modal.account-security-card">
								{byFingerprint(keys).map(([id, {key, devices}]) => (
									<KeyRow
										key={id}
										fingerprint={key.fingerprint}
										trusted={key.trusted}
										detail={
											key.fingerprint ? (
												<Devices ids={devices} data-flx="encryption.encryption-keys-modal.devices" />
											) : (
												<Trans>Device {key.device} cannot read your messages, because it did not publish a key.</Trans>
											)
										}
										onTrust={(trusted) => key.fingerprint && void setTrust(key.fingerprint, trusted)}
										data-flx="encryption.encryption-keys-modal.key-row"
									/>
								))}
							</AccountSecurityCard>
							<Modal.Description data-flx="encryption.encryption-keys-modal.modal-description--2">
								<Trans>If new messages do not decrypt, reset the keys. Your old messages stay.</Trans>
							</Modal.Description>
						</>
					)}
				</Modal.ContentLayout>
			</Modal.Content>
			<Modal.Footer data-flx="encryption.encryption-keys-modal.modal-footer">
				{has && (
					<Button
						variant="secondary"
						submitting={resetting}
						onClick={() => void reset()}
						data-flx="encryption.encryption-keys-modal.button"
					>
						<Trans>Reset keys</Trans>
					</Button>
				)}
				<Button onClick={() => ModalCommands.pop()} data-flx="encryption.encryption-keys-modal.button.pop">
					<Trans>Done</Trans>
				</Button>
			</Modal.Footer>
		</Modal.Root>
	);
});

export const EncryptionOff = () => (
	<StatusSlate
		Icon={LockKeyOpenIcon}
		title={<Trans>Encryption does not run</Trans>}
		description={<Trans>Check your connection, then reload the page to start it again.</Trans>}
		data-flx="encryption.encryption-keys-modal.encryption-off.status-slate"
	/>
);
