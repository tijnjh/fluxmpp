// SPDX-License-Identifier: AGPL-3.0-or-later
import {Avatar} from '@app/features/ui/components/Avatar';
import Users from '@app/features/user/state/Users';
import {activeReceipts} from '@app/xmpp/ReadReceipts';
import {Trans} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';
import styles from './SeenBy.module.css';

export const SeenBy = observer(({messageId, channelId}: {messageId: string; channelId: string}) => {
	const receipts = activeReceipts.get();
	const ids = receipts?.forMessage(messageId);
	if (!ids?.length) return null;
	const names = ids.map((id) => Users.getUser(id)?.displayName ?? 'Unknown');
	if (receipts?.everyone(channelId, messageId))
		return (
			<span className={styles.row}>
				<span aria-hidden="true">–</span>
				<Trans>Seen by everyone</Trans>
			</span>
		);
	return (
		<span className={styles.row} title={names.join(', ')}>
			<span aria-hidden="true">–</span> <Trans>Seen by</Trans>
			<span className={styles.faces}>
				{ids.slice(0, 4).map((id, index) => {
					const user = Users.getUser(id);
					return (
						<span key={id} className={styles.face} role="img" aria-label={names[index]}>
							{user ? <Avatar user={user} size={16} /> : '?'}
						</span>
					);
				})}
			</span>
			{ids.length > 4 && <span>+{ids.length - 4}</span>}
		</span>
	);
});
