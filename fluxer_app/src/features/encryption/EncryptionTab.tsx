// SPDX-License-Identifier: AGPL-3.0-or-later

import {ConfirmModal} from '@app/features/app/components/dialogs/ConfirmModal';
import {
	SettingsTabContainer,
	SettingsTabContent,
	SettingsTabSection,
} from '@app/features/app/components/dialogs/shared/SettingsTabLayout';
import styles from '@app/features/encryption/Encryption.module.css';
import {EncryptionKeysModal, EncryptionOff} from '@app/features/encryption/EncryptionKeysModal';
import {KeyRow, useKeys} from '@app/features/encryption/KeyRow';
import {personOf} from '@app/features/encryption/Person';
import {Button} from '@app/features/ui/button/Button';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {modal} from '@app/features/ui/commands/ModalCommands';
import * as ToastCommands from '@app/features/ui/commands/ToastCommands';
import {Avatar} from '@app/features/ui/components/Avatar';
import {Spinner} from '@app/features/ui/components/Spinner';
import {
	AccountSecurityCard,
	AccountSecurityEmptyRow,
	AccountSecurityRow,
} from '@app/features/user/components/modals/tabs/account_security_tab/AccountSecurityCard';
import {getRelativeDateString} from '@app/features/user/utils/DateFormatting';
import {activeKeys, type DeviceKey, type OmemoKeys} from '@app/xmpp/OmemoKeys';
import {msg} from '@lingui/core/macro';
import {Trans, useLingui} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useEffect, useState} from 'react';

const RESET_ALL_DONE_DESCRIPTOR = msg({
	message: 'Encryption with everyone is reset',
	comment: 'Toast after the OMEMO sessions with all people were made again.',
});
const RESET_ALL_PARTLY_DESCRIPTOR = msg({
	message: 'Could not reach the devices of: {names}',
	comment: 'Toast when the OMEMO sessions with some people could not be made again. {names} is a list of names.',
});
const RENEW_DONE_DESCRIPTOR = msg({
	message: 'This browser has a new key',
	comment: 'Toast after the user made a new OMEMO key for this browser.',
});
const FAILED_DESCRIPTOR = msg({
	message: 'That did not work. Check your connection, then reload the page and try again.',
	comment: 'Toast when a change to the encryption keys of the user failed.',
});

const Reset = ({keys, onRenewed}: {keys: OmemoKeys; onRenewed: () => Promise<void>}) => {
	const {i18n} = useLingui();
	const attempt = async (work: () => Promise<void>) => {
		try {
			await work();
		} catch (error) {
			console.warn('[EncryptionTab] could not change the keys', error);
			ToastCommands.createToast({type: 'error', children: i18n._(FAILED_DESCRIPTOR)});
		}
	};
	const resetAll = async () => {
		const failed = await keys.resetAll();
		const names = failed.map((jid) => personOf(jid).name).join(', ');
		ToastCommands.createToast(
			names
				? {type: 'error', timeout: 6000, children: i18n._(RESET_ALL_PARTLY_DESCRIPTOR, {names})}
				: {type: 'success', children: i18n._(RESET_ALL_DONE_DESCRIPTOR)},
		);
	};
	const renew = async () => {
		await keys.renew();
		ToastCommands.createToast({type: 'success', children: i18n._(RENEW_DONE_DESCRIPTOR)});
		await onRenewed();
	};
	const confirmResetAll = () =>
		ModalCommands.push(
			modal(() => (
				<ConfirmModal
					title={<Trans>Reset the keys with everyone?</Trans>}
					description={
						<Trans>
							This browser starts the encryption again with each person you exchanged encrypted messages with. Your own
							key and your old messages stay.
						</Trans>
					}
					primaryText={<Trans>Reset all</Trans>}
					onPrimary={() => attempt(resetAll)}
					data-flx="encryption.encryption-tab.confirm-reset-all.confirm-modal"
				/>
			)),
		);
	const confirmRenew = () =>
		ModalCommands.push(
			modal(() => (
				<ConfirmModal
					title={<Trans>Make a new key?</Trans>}
					description={
						<Trans>
							People see a new fingerprint for you, and some apps ask them to trust it before they can write to you
							again. This browser cannot read messages that are still on their way to it. Your old messages stay, and
							your other devices keep their own key.
						</Trans>
					}
					primaryText={<Trans>Make a new key</Trans>}
					primaryVariant="danger"
					onPrimary={() => attempt(renew)}
					data-flx="encryption.encryption-tab.confirm-renew.confirm-modal"
				/>
			)),
		);
	return (
		<AccountSecurityCard data-flx="encryption.encryption-tab.reset.account-security-card">
			<AccountSecurityRow
				label={<Trans>Reset the keys with everyone</Trans>}
				description={<Trans>For when new messages from more than one person do not decrypt.</Trans>}
				data-flx="encryption.encryption-tab.reset.account-security-row"
			>
				<Button
					variant="secondary"
					small={true}
					onClick={confirmResetAll}
					data-flx="encryption.encryption-tab.reset.button.confirm-reset-all"
				>
					<Trans>Reset all</Trans>
				</Button>
			</AccountSecurityRow>
			<AccountSecurityRow
				label={<Trans>Make a new key</Trans>}
				description={<Trans>For when you think that someone else has the key of this browser.</Trans>}
				data-flx="encryption.encryption-tab.reset.account-security-row--2"
			>
				<Button
					variant="danger"
					small={true}
					onClick={confirmRenew}
					data-flx="encryption.encryption-tab.reset.button.confirm-renew"
				>
					<Trans>New key</Trans>
				</Button>
			</AccountSecurityRow>
		</AccountSecurityCard>
	);
};

const People = observer(({keys}: {keys: OmemoKeys}) => {
	const [jids, setJids] = useState<Array<string>>([]);
	useEffect(() => {
		void keys.people().then(setJids, () => {});
	}, [keys]);
	const people = jids.map(personOf).sort((one, other) => one.name.localeCompare(other.name));
	return (
		<AccountSecurityCard data-flx="encryption.encryption-tab.people.account-security-card">
			{people.length === 0 && (
				<AccountSecurityEmptyRow data-flx="encryption.encryption-tab.people.account-security-empty-row">
					<Trans>Nobody you know uses an app with OMEMO yet.</Trans>
				</AccountSecurityEmptyRow>
			)}
			{people.map(({jid, user, name}) => (
				<div key={jid} className={styles.person} data-flx="encryption.encryption-tab.people.person">
					{user && <Avatar user={user} size={32} data-flx="encryption.encryption-tab.people.avatar" />}
					<div className={styles.personText} data-flx="encryption.encryption-tab.people.person-text">
						<span className={styles.personName} data-flx="encryption.encryption-tab.people.person-name">
							{name}
						</span>
						<span className={styles.personJid} data-flx="encryption.encryption-tab.people.person-jid">
							{jid}
						</span>
					</div>
					<Button
						variant="secondary"
						small={true}
						onClick={() =>
							ModalCommands.push(
								modal(() => (
									<EncryptionKeysModal jid={jid} data-flx="encryption.encryption-tab.people.encryption-keys-modal" />
								)),
							)
						}
						data-flx="encryption.encryption-tab.people.button.push"
					>
						<Trans>Keys</Trans>
					</Button>
				</div>
			))}
		</AccountSecurityCard>
	);
});

const Started = ({seen}: {seen: number | null}) => {
	const {i18n} = useLingui();
	if (seen === null) return null;
	const when = getRelativeDateString(seen, i18n);
	return (
		<>
			{'. '}
			<Trans>Last started: {when}</Trans>
		</>
	);
};

interface OwnDevicesProps {
	/** every device of ours but this browser */
	devices: Array<DeviceKey>;
	/** the fingerprint of this browser */
	own: string | null;
	onRemove: (devices: Array<number>) => Promise<void>;
	onTrust: (fingerprint: string, trusted: boolean) => Promise<void>;
}

const OwnDevices = ({devices, own, onRemove, onTrust}: OwnDevicesProps) => {
	const [removing, setRemoving] = useState<Array<number>>([]);
	const remove = async (ids: Array<number>) => {
		setRemoving(ids);
		await onRemove(ids);
		setRemoving([]);
	};
	const removeButton = (ids: Array<number>, label: React.ReactNode) => (
		<Button
			variant="secondary"
			small={true}
			submitting={ids.every((id) => removing.includes(id))}
			onClick={() => void remove(ids)}
			data-flx="encryption.encryption-tab.remove-button.button"
		>
			{label}
		</Button>
	);
	return (
		<SettingsTabSection
			title={<Trans>Your other devices</Trans>}
			description={
				<Trans>
					Messages are also encrypted for these. Remove the ones that you do not use anymore. A device that you still
					use comes back by itself.
				</Trans>
			}
			actions={
				devices.length > 1 &&
				removeButton(
					devices.map(({device}) => device),
					<Trans>Remove all</Trans>,
				)
			}
			data-flx="encryption.encryption-tab.own-devices.settings-tab-section"
		>
			<AccountSecurityCard data-flx="encryption.encryption-tab.own-devices.account-security-card">
				{devices.length === 0 && (
					<AccountSecurityEmptyRow data-flx="encryption.encryption-tab.own-devices.account-security-empty-row">
						<Trans>No other devices.</Trans>
					</AccountSecurityEmptyRow>
				)}
				{devices.map(({device, fingerprint, trusted, seen}) =>
					fingerprint && fingerprint === own ? (
						<AccountSecurityRow
							key={device}
							label={<Trans>Device {device}</Trans>}
							description={
								<>
									<Trans>Same key as this browser</Trans>
									<Started seen={seen} data-flx="encryption.encryption-tab.own-devices.started" />
								</>
							}
							data-flx="encryption.encryption-tab.own-devices.account-security-row"
						>
							{removeButton([device], <Trans>Remove</Trans>)}
						</AccountSecurityRow>
					) : (
						<KeyRow
							key={device}
							fingerprint={fingerprint}
							trusted={trusted}
							detail={
								<>
									<Trans>Device {device}</Trans>
									<Started seen={seen} data-flx="encryption.encryption-tab.own-devices.started--2" />
								</>
							}
							onTrust={fingerprint ? (value) => void onTrust(fingerprint, value) : undefined}
							data-flx="encryption.encryption-tab.own-devices.key-row"
						>
							{removeButton([device], <Trans>Remove</Trans>)}
						</KeyRow>
					),
				)}
			</AccountSecurityCard>
		</SettingsTabSection>
	);
};

const Page = ({children}: {children: React.ReactNode}) => (
	<SettingsTabContainer data-flx="encryption.encryption-tab.page.settings-tab-container">
		<SettingsTabContent data-flx="encryption.encryption-tab.page.settings-tab-content">{children}</SettingsTabContent>
	</SettingsTabContainer>
);

const EncryptionTab: React.FC = observer(() => {
	const {i18n} = useLingui();
	const manager = activeKeys.get();
	const {keys, reload, setTrust} = useKeys(manager?.me);
	if (!manager || keys === 'off') {
		return (
			<Page data-flx="encryption.encryption-tab.page">
				<EncryptionOff data-flx="encryption.encryption-tab.encryption-off" />
			</Page>
		);
	}
	if (keys === null) {
		return (
			<Page data-flx="encryption.encryption-tab.page--2">
				<div className={styles.loading} data-flx="encryption.encryption-tab.loading">
					<Spinner data-flx="encryption.encryption-tab.spinner" />
				</div>
			</Page>
		);
	}
	const own = keys.find((key) => key.current);
	const others = keys.filter((key) => !key.current).sort((one, other) => (other.seen ?? 0) - (one.seen ?? 0));
	const remove = async (devices: Array<number>) => {
		try {
			await manager.remove(devices);
		} catch (error) {
			console.warn('[EncryptionTab] could not remove a device', error);
			ToastCommands.createToast({type: 'error', children: i18n._(FAILED_DESCRIPTOR)});
		}
		await reload();
	};
	return (
		<Page data-flx="encryption.encryption-tab.page--3">
			<SettingsTabSection
				title={<Trans>This browser</Trans>}
				description={
					<Trans>People see this fingerprint for you. Compare it with them to know that nobody listens in.</Trans>
				}
				data-flx="encryption.encryption-tab.settings-tab-section"
			>
				<AccountSecurityCard data-flx="encryption.encryption-tab.account-security-card">
					{own && (
						<KeyRow
							fingerprint={own.fingerprint}
							trusted={true}
							detail={<Trans>Device {own.device}</Trans>}
							data-flx="encryption.encryption-tab.key-row"
						/>
					)}
				</AccountSecurityCard>
			</SettingsTabSection>
			<OwnDevices
				devices={others}
				own={own?.fingerprint ?? null}
				onRemove={remove}
				onTrust={setTrust}
				data-flx="encryption.encryption-tab.own-devices"
			/>
			<SettingsTabSection
				title={<Trans>People</Trans>}
				description={<Trans>Compare the keys of a person, turn one off, or reset them.</Trans>}
				data-flx="encryption.encryption-tab.settings-tab-section--2"
			>
				<People keys={manager} data-flx="encryption.encryption-tab.people" />
			</SettingsTabSection>
			<SettingsTabSection title={<Trans>Reset</Trans>} data-flx="encryption.encryption-tab.settings-tab-section--3">
				<Reset keys={manager} onRenewed={reload} data-flx="encryption.encryption-tab.reset" />
			</SettingsTabSection>
		</Page>
	);
});

export default EncryptionTab;
