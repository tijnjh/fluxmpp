// SPDX-License-Identifier: AGPL-3.0-or-later

// the text that shows in place of a message or file that cant be decrypted. each notice says what
// happened, on whose side the problem is, and what the user can do about it

type Side = 'yours' | 'theirs' | 'both' | 'room';

interface Notice {
	title: string;
	side: Side;
	why: string;
	todo: string;
	details?: string;
}

const SIDE_LABEL: Record<Side, string> = {
	yours: 'problem on your side',
	theirs: 'problem on their side',
	both: 'problem between your device and theirs',
	room: 'problem with the room settings',
};

function render({title, side, why, todo, details}: Notice) {
	const lines = [`🔒 **${title}**`, `-# ${SIDE_LABEL[side]}: ${why}`, `-# what to do: ${todo}`];
	if (details) lines.push(`-# details: ${details}`);
	return lines.join('\n');
}

function messageOf(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}

/** a message that omemo could not decrypt. `fromSelf` is true when one of our other devices sent it */
export function decryptFailedNotice(error: unknown, fromSelf: boolean) {
	const message = messageOf(error);
	const sender = fromSelf ? 'your other app' : 'the app of the sender';

	if (message.includes('not encrypted for this device')) {
		return render({
			title: 'this message was not encrypted for this browser',
			side: fromSelf ? 'yours' : 'theirs',
			why: `${sender} did not know about this browser when it sent the message. this is normal for messages that were sent before you signed in here`,
			todo: fromSelf
				? 'read it in your other app. if new messages also show this, open the OMEMO settings of your other app and trust this browser'
				: 'read it on a device that you used at that time. if new messages also show this, their app must trust the key of this browser. fluxmpp asks for that in the chats with your contacts and in private rooms',
		});
	}
	if (message.includes('Message key not found')) {
		return render({
			title: 'this message was already decrypted here, and its text is gone',
			side: 'yours',
			why: 'each message key works only one time. this browser used the key before, but the saved text was removed, for example when the site data was cleared',
			todo: 'read it on another device. you cannot decrypt it again in this browser',
		});
	}
	if (message.includes('Over 2000 messages')) {
		return render({
			title: 'this message is too far ahead of the last message this browser got',
			side: 'theirs',
			why: `${sender} sent more than 2000 messages that this browser did not get`,
			todo: fromSelf ? 'read it in your other app' : 'ask the sender to send the message again',
		});
	}
	if (
		message.includes('Bad MAC') ||
		message.includes('No session') ||
		message.includes('No record') ||
		message.includes('Identity key changed') ||
		message.includes('Unknown identity') ||
		message.includes('Missing Signed PreKey') ||
		message.includes('Incompatible version')
	) {
		return render({
			title: 'the encrypted session is out of sync',
			side: 'both',
			why: 'the encryption keys of this browser and of the other device do not match. this usually occurs when one side made new keys, for example after a reinstall, a new browser, or cleared site data',
			todo: fromSelf
				? 'in the settings, under Encryption, choose "Reset all". then new messages from your other app can be read here'
				: 'in the settings, under Encryption, open the keys of the sender and choose "Reset keys". then ask them to send the message again',
			details: message,
		});
	}
	if (message.includes('omemo is not ready')) {
		return omemoNotRunningNotice();
	}
	if (message === 'OperationError' || message.includes('decrypt')) {
		return render({
			title: 'the encrypted text is damaged',
			side: 'theirs',
			why: `the key was correct, but the text that ${sender} sent does not decrypt`,
			todo: fromSelf ? 'read it in your other app' : 'ask the sender to send the message again',
			details: message,
		});
	}
	return render({
		title: 'this message could not be decrypted',
		side: 'both',
		why: 'an unknown OMEMO error occurred',
		todo: fromSelf
			? 'read it in your other app'
			: 'ask the sender to send the message again. if it keeps happening, reload the page',
		details: message,
	});
}

export function omemoNotRunningNotice() {
	return render({
		title: 'this message is encrypted, and OMEMO is not running yet',
		side: 'yours',
		why: 'the encryption of this browser did not start, for example because the connection was lost while it started',
		todo: 'reload the page. the message is not lost, because its key is not used yet',
	});
}

export function roomSenderUnknownNotice() {
	return render({
		title: 'this message is encrypted, but the room does not show who sent it',
		side: 'room',
		why: 'to decrypt a message, this browser must know the real address of the sender. the room hides the real addresses of its members, or the sender is no longer in the room',
		todo: 'if the room is anonymous, ask a room owner to make it non-anonymous. OMEMO in rooms only works then. if the sender left the room, you cannot decrypt this older message here',
	});
}

export function fileFailedNotice(error: unknown) {
	const message = messageOf(error);
	const status = /download failed: (\d+)/.exec(message)?.[1];
	if (status === '404' || status === '410') {
		return render({
			title: 'this encrypted file is no longer on the server',
			side: 'theirs',
			why: 'the upload server of the sender deleted the file. many servers delete uploads after some days',
			todo: 'ask the sender to send the file again',
		});
	}
	if (status) {
		return render({
			title: 'this encrypted file could not be downloaded',
			side: 'theirs',
			why: `the upload server of the sender gave an error (${status})`,
			todo: 'try again later. if it still fails, ask the sender to send the file again',
		});
	}
	if (message === 'OperationError' || message.includes('decrypt')) {
		return render({
			title: 'this encrypted file is damaged',
			side: 'theirs',
			why: 'the file was downloaded, but it does not decrypt with the key in the message',
			todo: 'ask the sender to send the file again',
			details: message,
		});
	}
	return render({
		title: 'this encrypted file could not be opened',
		side: 'yours',
		why: 'the download failed, possibly because of the connection',
		todo: 'check your connection and reload the page',
		details: message,
	});
}
