// SPDX-License-Identifier: AGPL-3.0-or-later

// xmppcord: shows what the xmpp session does in the background, and when it is not connected. it
// is hidden only when the session is online and has nothing to do

import styles from '@app/features/app/components/layout/app_layout/nagbars/ConnectionNagbar.module.css';
import {Nagbar} from '@app/features/app/components/layout/Nagbar';
import {NagbarContent} from '@app/features/app/components/layout/NagbarContent';
import {NAGBAR_TONES, type NagbarTone, NagbarToneKind} from '@app/features/app/components/layout/NagbarTones';
import {Typing} from '@app/features/channel/components/ChannelTyping';
import XmppActivity from '@app/xmpp/XmppActivity';
import {observer} from 'mobx-react-lite';

const TYPING_INDICATOR_VIEWBOX_SCALE = 20;

interface XmppStatus {
	message: string;
	tone: NagbarTone;
	busy: boolean;
}

/** the most important thing to show now, or null when everything works */
export function xmppStatus(): XmppStatus | null {
	const {connection, network, failure, current} = XmppActivity;
	if (connection === 'rejected') {
		return {
			message: 'the xmpp server did not accept your password, so you are not connected. sign out and sign in again',
			tone: NAGBAR_TONES[NagbarToneKind.DANGER],
			busy: false,
		};
	}
	if (connection !== 'idle' && !network) {
		return {
			message: 'you are offline. messages are not sent or received until your network is back',
			tone: NAGBAR_TONES[NagbarToneKind.ALERT],
			busy: true,
		};
	}
	if (connection === 'offline') {
		return {
			message: 'not connected to the xmpp server, so messages are out of sync. reconnecting',
			tone: NAGBAR_TONES[NagbarToneKind.ALERT],
			busy: true,
		};
	}
	if (connection === 'connecting') {
		return {message: 'connecting to the xmpp server', tone: NAGBAR_TONES[NagbarToneKind.NEUTRAL], busy: true};
	}
	if (failure) {
		return {message: failure, tone: NAGBAR_TONES[NagbarToneKind.ALERT], busy: false};
	}
	if (current) {
		return {message: current, tone: NAGBAR_TONES[NagbarToneKind.NEUTRAL], busy: true};
	}
	return null;
}

export const XmppStatusNagbar = observer(({isMobile}: {isMobile: boolean}) => {
	const status = xmppStatus();
	if (!status) return null;
	return (
		<Nagbar
			isMobile={isMobile}
			backgroundColor={status.tone.backgroundColor}
			textColor={status.tone.textColor}
			data-flx="app.app-layout.nagbars.xmpp-status-nagbar.nagbar"
		>
			<NagbarContent
				isMobile={isMobile}
				message={
					<div className={styles.message} data-flx="app.app-layout.nagbars.xmpp-status-nagbar.message">
						{status.busy && (
							<Typing
								className={styles.indicator}
								size={TYPING_INDICATOR_VIEWBOX_SCALE}
								color={status.tone.textColor}
								data-flx="app.app-layout.nagbars.xmpp-status-nagbar.indicator"
							/>
						)}
						<span data-flx="app.app-layout.nagbars.xmpp-status-nagbar.text">{status.message}</span>
					</div>
				}
				data-flx="app.app-layout.nagbars.xmpp-status-nagbar.content"
			/>
		</Nagbar>
	);
});
