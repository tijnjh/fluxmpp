// SPDX-License-Identifier: AGPL-3.0-or-later

import {GenericErrorModal} from '@app/features/app/components/alerts/GenericErrorModal';
import {msg} from '@lingui/core/macro';
import {useLingui} from '@lingui/react/macro';
import {observer} from 'mobx-react-lite';

const YOUR_MESSAGE_DIDN_T_SEND_DESCRIPTOR = msg({
	message: "Your message didn't send",
	comment: 'Label in the message send failed modal.',
});
const ONE_OR_MORE_ATTACHMENTS_COULDN_T_BE_READ_DESCRIPTOR = msg({
	message:
		"One or more attachments couldn't be read or uploaded. The file may have been moved or deleted. Add it again and retry.",
	comment: 'Error message in the message send failed modal.',
});
const TRY_SENDING_YOUR_MESSAGE_AGAIN_DESCRIPTOR = msg({
	message: 'Try sending your message again.',
	comment: 'Description text in the message send failed modal.',
});
const KEYS_ARE_OFF_DESCRIPTOR = msg({
	message: 'You turned off all encryption keys of this person. Turn a key on in the settings, under Encryption.',
	comment: 'Description text in the message send failed modal, when no OMEMO key of the recipient is on.',
});

interface MessageSendFailedModalProps {
	hasAttachments?: boolean;
	keysOff?: boolean;
}

export const MessageSendFailedModal = observer(({hasAttachments, keysOff}: MessageSendFailedModalProps) => {
	const {i18n} = useLingui();
	let message = TRY_SENDING_YOUR_MESSAGE_AGAIN_DESCRIPTOR;
	if (keysOff) message = KEYS_ARE_OFF_DESCRIPTOR;
	else if (hasAttachments) message = ONE_OR_MORE_ATTACHMENTS_COULDN_T_BE_READ_DESCRIPTOR;
	return (
		<GenericErrorModal
			title={i18n._(YOUR_MESSAGE_DIDN_T_SEND_DESCRIPTOR)}
			message={i18n._(message)}
			data-flx="messaging.message-send-failed-modal.generic-error-modal"
		/>
	);
});
