// SPDX-License-Identifier: AGPL-3.0-or-later

// xmppcord: shows what the xmpp session does in the background, and when it is not connected. it
// floats over the page as a toast, so that the layout does not move when it comes and goes

import styles from '@app/features/app/components/layout/XmppStatusToast.module.css';
import {Typing} from '@app/features/channel/components/ChannelTyping';
import * as ToastCommands from '@app/features/ui/commands/ToastCommands';
import XmppActivity from '@app/xmpp/XmppActivity';
import {WarningIcon} from '@phosphor-icons/react';
import {observer} from 'mobx-react-lite';
import {useEffect, useState} from 'react';

/**
 * the toast stays this long after the work ends. the next task only shows after a short delay, so
 * without this the toast leaves and comes back between two tasks
 */
const LINGER_MS = 700;

interface XmppStatus {
	message: string;
	tone: 'neutral' | 'warning' | 'danger';
	busy: boolean;
}

/** the most important thing to show now, or null when everything works */
function xmppStatus(): XmppStatus | null {
	const {connection, network, failure, current} = XmppActivity;
	if (connection === 'rejected') {
		return {
			message: 'the xmpp server did not accept your password, so you are not connected. sign out and sign in again',
			tone: 'danger',
			busy: false,
		};
	}
	if (connection !== 'idle' && !network) {
		return {
			message: 'you are offline. messages are not sent or received until your network is back',
			tone: 'warning',
			busy: true,
		};
	}
	if (connection === 'offline') {
		return {
			message: 'not connected to the xmpp server, so messages are out of sync. reconnecting',
			tone: 'warning',
			busy: true,
		};
	}
	if (connection === 'connecting') return {message: 'connecting to the xmpp server', tone: 'neutral', busy: true};
	if (failure) return {message: failure, tone: 'warning', busy: false};
	if (current) return {message: current, tone: 'neutral', busy: true};
	return null;
}

/**
 * what a tap puts away. progress texts change all the time, so one tap hides all of the progress
 * until the work is done. a problem with a different text shows again
 */
const dismissKey = ({tone, message}: XmppStatus) => (tone === 'neutral' ? 'progress' : message);

export const XmppStatusToast = observer(() => {
	const status = xmppStatus();
	const [shown, setShown] = useState<XmppStatus | null>(status);
	const [dismissed, setDismissed] = useState<string | null>(null);
	// the message alone tells two statuses apart, and xmppStatus() makes a new object on each render
	useEffect(() => {
		if (status) {
			setShown(status);
			return;
		}
		const timer = setTimeout(() => {
			setShown(null);
			setDismissed(null);
		}, LINGER_MS);
		return () => clearTimeout(timer);
	}, [status?.message]);
	useEffect(() => {
		if (!shown || dismissKey(shown) === dismissed) {
			ToastCommands.setStandingToast(null);
			return;
		}
		const {message, tone, busy} = shown;
		ToastCommands.setStandingToast({
			type: tone === 'danger' ? 'error' : 'info',
			persistent: true,
			onClick: () => setDismissed(dismissKey(shown)),
			children: (
				<span className={styles.status} data-flx="app.xmpp-status-toast.status">
					{busy && (
						<Typing
							className={styles.indicator}
							color={tone === 'warning' ? 'var(--status-idle)' : 'var(--text-primary)'}
							data-flx="app.xmpp-status-toast.indicator"
						/>
					)}
					{!busy && tone === 'warning' && (
						<WarningIcon weight="fill" className={styles.warning} data-flx="app.xmpp-status-toast.warning" />
					)}
					<span data-flx="app.xmpp-status-toast.message">{message}</span>
				</span>
			),
		});
	}, [shown, dismissed]);
	useEffect(() => () => ToastCommands.setStandingToast(null), []);
	return null;
});
