// SPDX-License-Identifier: AGPL-3.0-or-later
import Accessibility from '@app/features/accessibility/state/Accessibility';
import {formatList} from '@app/features/i18n/utils/IntlCache';
import type {Message} from '@app/features/messaging/models/MessagingMessage';
import Messages from '@app/features/messaging/state/MessagingMessages';
import {Avatar} from '@app/features/ui/components/Avatar';
import FocusRing from '@app/features/ui/focus_ring/FocusRing';
import {Popout} from '@app/features/ui/popover/PopoverPopout';
import Users from '@app/features/user/state/Users';
import {getFormattedTime, getRelativeDateString} from '@app/features/user/utils/DateFormatting';
import {getCurrentLocale} from '@app/features/user/utils/LocaleUtils';
import * as NicknameUtils from '@app/features/user/utils/NicknameUtils';
import {activeReceipts, type ReadReceipts} from '@app/xmpp/ReadReceipts';
import {MessageStates} from '@fluxer/constants/src/ChannelConstants';
import type {I18n} from '@lingui/core';
import {msg, plural} from '@lingui/core/macro';
import {Trans, useLingui} from '@lingui/react/macro';
import {AnimatePresence, motion} from 'framer-motion';
import {computed, type IComputedValue} from 'mobx';
import {observer} from 'mobx-react-lite';
import styles from './SeenBy.module.css';

const SEEN_DESCRIPTOR = msg({
	message: 'Seen',
	comment: 'Line under your message in a direct chat, when the time the other person read it is not known.',
});
const SEEN_AT_DESCRIPTOR = msg({
	message: 'Seen {when}',
	comment: 'Line under your message in a direct chat. {when} is a time, or a day and a time, like "2:41 PM".',
});
const SEEN_BY_EVERYONE_DESCRIPTOR = msg({
	message: 'Seen by everyone',
	comment: 'Line under your message in a room that all people in it have read.',
});
const SEEN_BY_DESCRIPTOR = msg({
	message: 'Seen by {names}',
	comment: 'Line under your message in a room. {names} is a list of names, like "bob, carol and 2 others".',
});

/** the names that fit in the line. with more readers, the last ones become a number */
const MAX_NAMES = 3;
const EASE = [0.32, 0.72, 0, 1] as const;

/** the text goes down, as the reader does: it comes in from above and leaves to below */
const LINE = {
	above: {height: 0, opacity: 0},
	here: {height: 'auto', opacity: 1},
	below: {height: 0, opacity: 0},
};
const TEXT = {above: {y: -10}, here: {y: 0}, below: {y: 10}};

const newestSeen = new Map<string, IComputedValue<string | undefined>>();

/** your newest message in a chat that someone read, which is the only one with a line */
function newestSeenIn(channelId: string): string | undefined {
	let value = newestSeen.get(channelId);
	if (!value) {
		value = computed(() => {
			const receipts = activeReceipts.get();
			void Messages.version;
			const messages = Messages.getCachedMessages(channelId);
			// back in the history, the newest one can be below what is loaded
			if (!receipts || !messages || messages.hasMoreAfter) return undefined;
			return messages.searchFromNewest(
				(message) =>
					message.isCurrentUserAuthor() &&
					message.state === MessageStates.SENT &&
					message.isUserMessage() &&
					receipts.readersOf(channelId, message.id).length > 0,
			)?.id;
		});
		newestSeen.set(channelId, value);
	}
	return value.get();
}

function nameOf(user: string, guildId: string): string {
	const known = Users.getUser(user);
	return known ? NicknameUtils.getNickname(known, guildId) : '?';
}

function textOf(receipts: ReadReceipts, message: Message, guildId: string | undefined, i18n: I18n): string {
	if (!guildId) {
		const time = receipts.readAt(message.channelId, message.id);
		if (time === undefined) return i18n._(SEEN_DESCRIPTOR);
		const today = new Date(time).toDateString() === new Date().toDateString();
		return i18n._(SEEN_AT_DESCRIPTOR, {when: today ? getFormattedTime(time) : getRelativeDateString(time, i18n)});
	}
	if (receipts.everyone(message.channelId, message.id)) return i18n._(SEEN_BY_EVERYONE_DESCRIPTOR);
	const names = receipts.readersOf(message.channelId, message.id).map((user) => nameOf(user, guildId));
	if (names.length > MAX_NAMES) {
		const others = names.length - MAX_NAMES + 1;
		names.splice(MAX_NAMES - 1, others, i18n._(msg`${plural(others, {one: '# other', other: '# others'})}`));
	}
	return i18n._(SEEN_BY_DESCRIPTOR, {
		names: formatList(names, {locale: getCurrentLocale(), style: 'long', type: 'conjunction'}),
	});
}

const People = ({users, guildId}: {users: ReadonlyArray<string>; guildId: string}) =>
	users.map((id) => {
		const user = Users.getUser(id);
		return (
			<li key={id} className={styles.person} data-flx="channel.seen-by.people.person">
				{user && <Avatar user={user} size={20} guildId={guildId} data-flx="channel.seen-by.people.avatar" />}
				<span className={styles.name} data-flx="channel.seen-by.people.name">
					{nameOf(id, guildId)}
				</span>
			</li>
		);
	});

const Readers = observer(({message, guildId}: {message: Message; guildId: string}) => {
	const receipts = activeReceipts.get();
	const readers = receipts?.readersOf(message.channelId, message.id) ?? [];
	const missing = receipts?.missingOf(message.channelId, message.id) ?? [];
	return (
		<div className={styles.card} data-flx="channel.seen-by.readers.card">
			<p className={styles.label} data-flx="channel.seen-by.readers.label">
				<Trans>Seen by</Trans>
			</p>
			<ul data-flx="channel.seen-by.readers.ul">
				<People users={readers} guildId={guildId} data-flx="channel.seen-by.readers.people" />
			</ul>
			{missing.length > 0 && (
				<>
					<p className={styles.label} data-flx="channel.seen-by.readers.label--2">
						<Trans>Not seen yet</Trans>
					</p>
					<ul data-flx="channel.seen-by.readers.ul--2">
						<People users={missing} guildId={guildId} data-flx="channel.seen-by.readers.people--2" />
					</ul>
				</>
			)}
		</div>
	);
});

/** says under your newest read message who read it, or when */
export const SeenBy = observer(({message, guildId}: {message: Message; guildId: string | undefined}) => {
	const {i18n} = useLingui();
	const receipts = activeReceipts.get();
	const shown = receipts !== null && newestSeenIn(message.channelId) === message.id;
	const text = shown ? textOf(receipts, message, guildId, i18n) : '';
	// while the history comes in, the line would run through all of it
	const still = Accessibility.useReducedMotion || Messages.getCachedMessages(message.channelId)?.loadingMore === true;
	const transition = {duration: 0.32, ease: EASE};
	const words = still ? (
		<span className={styles.text} data-flx="channel.seen-by.text">
			{text}
		</span>
	) : (
		<AnimatePresence initial={false} mode="popLayout" data-flx="channel.seen-by.animate-presence">
			<motion.span
				key={text}
				className={styles.text}
				initial={{y: -12, opacity: 0}}
				animate={{y: 0, opacity: 1}}
				exit={{y: 12, opacity: 0}}
				transition={transition}
				data-flx="channel.seen-by.text"
			>
				{text}
			</motion.span>
		</AnimatePresence>
	);
	const line = shown && (
		<motion.div
			className={styles.line}
			variants={LINE}
			initial={still ? false : 'above'}
			animate="here"
			exit="below"
			transition={transition}
			data-flx="channel.seen-by.line"
		>
			<motion.div className={styles.inner} variants={TEXT} transition={transition} data-flx="channel.seen-by.inner">
				{guildId ? (
					<Popout
						position="top-start"
						render={() => <Readers message={message} guildId={guildId} data-flx="channel.seen-by.readers" />}
						data-flx="channel.seen-by.popout"
					>
						<FocusRing offset={2} data-flx="channel.seen-by.focus-ring">
							<button type="button" className={styles.button} aria-haspopup="dialog" data-flx="channel.seen-by.button">
								{words}
							</button>
						</FocusRing>
					</Popout>
				) : (
					words
				)}
			</motion.div>
		</motion.div>
	);
	// without motion, the line has to leave one message and be at the other in the same frame
	return still ? (
		line
	) : (
		<AnimatePresence initial={false} data-flx="channel.seen-by.animate-presence">
			{line}
		</AnimatePresence>
	);
});
