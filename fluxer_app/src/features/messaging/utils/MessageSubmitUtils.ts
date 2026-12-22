// SPDX-License-Identifier: AGPL-3.0-or-later

import {Message} from '@app/features/messaging/models/MessagingMessage';
import {
	UploadingAttachment,
	type UploadingAttachmentListOptions,
} from '@app/features/messaging/models/UploadingAttachment';
import {CloudUpload} from '@app/features/messaging/upload/CloudUpload';
import {normalizeMessageContent} from '@app/features/messaging/utils/MessageRequestUtils';
import {channelLetsModeratorsSeeVotes} from '@app/features/messaging/utils/PollUtils';
import type {User} from '@app/features/user/models/User';
import {MessageStates, MessageTypes} from '@fluxer/constants/src/ChannelConstants';
import {POLL_DEFAULT_DURATION_HOURS, PollLayoutTypes, PollResultsVisibility} from '@fluxer/constants/src/PollConstants';
import type {MessageAttachment, MessageStickerItem} from '@fluxer/schema/src/domains/message/MessageResponseSchemas';
import type {MessageCreatePoll, MessagePollResponse} from '@fluxer/schema/src/domains/message/PollSchemas';

interface MessageSubmitData {
	content: string;
	channelId: string;
	nonce: string;
	currentUser: User;
	stickers?: Array<MessageStickerItem>;
	favoriteMemeId?: string;
	poll?: MessageCreatePoll;
}

const HOUR_MS = 3_600_000;

function optimisticResultsVisibility(request: MessageCreatePoll): PollResultsVisibility {
	switch (request.results_visibility) {
		case PollResultsVisibility.ALWAYS:
			return PollResultsVisibility.ALWAYS;
		case PollResultsVisibility.AFTER_VOTING:
			return PollResultsVisibility.AFTER_VOTING;
		case PollResultsVisibility.AFTER_END:
			return PollResultsVisibility.AFTER_END;
		default:
			return request.anonymous_voting ? PollResultsVisibility.AFTER_END : PollResultsVisibility.ALWAYS;
	}
}

function buildOptimisticPoll(request: MessageCreatePoll, channelId: string): MessagePollResponse {
	return {
		question: {text: request.question.text},
		answers: request.answers.map((answer, index) => {
			const emoji = answer.poll_media.emoji;
			return {
				answer_id: index + 1,
				poll_media: {
					text: answer.poll_media.text,
					...(emoji?.name
						? {
								emoji: {
									id: emoji.id == null ? null : String(emoji.id),
									name: emoji.name,
									animated: emoji.animated ?? false,
								},
							}
						: {}),
				},
			};
		}),
		expiry: new Date(Date.now() + (request.duration ?? POLL_DEFAULT_DURATION_HOURS) * HOUR_MS).toISOString(),
		allow_multiselect: request.allow_multiselect ?? false,
		anonymous_voting: request.anonymous_voting ?? false,
		moderators_see_votes: request.anonymous_voting === true && channelLetsModeratorsSeeVotes(channelId),
		results_visibility: optimisticResultsVisibility(request),
		layout_type: request.layout_type ?? PollLayoutTypes.DEFAULT,
	};
}

export function createUploadingAttachments(
	claimedAttachments: Array<{
		filename: string;
		file: {
			size: number;
		};
	}>,
	options: UploadingAttachmentListOptions,
): Array<MessageAttachment> {
	return UploadingAttachment.fromClaimedAttachments(claimedAttachments, options);
}

export function createOptimisticMessage(data: MessageSubmitData, attachments: Array<MessageAttachment>): Message {
	const normalized = normalizeMessageContent(data.content);
	const content = normalized.content;
	const flags = normalized.flags;
	return new Message({
		id: data.nonce,
		channel_id: data.channelId,
		author: data.currentUser.toJSON(),
		type: MessageTypes.DEFAULT,
		flags,
		pinned: false,
		mention_everyone: false,
		content,
		timestamp: new Date().toISOString(),
		mentions: [],
		state: MessageStates.SENDING,
		nonce: data.nonce,
		attachments,
		poll: data.poll ? buildOptimisticPoll(data.poll, data.channelId) : undefined,
		_pollRequest: data.poll,
	});
}

export function claimMessageAttachments(
	channelId: string,
	nonce: string,
	content: string,
): Array<{
	filename: string;
	file: {
		size: number;
	};
}> {
	const normalized = normalizeMessageContent(content);
	return CloudUpload.claimAttachmentsForMessage(channelId, nonce, undefined, {
		content: normalized.content,
		flags: normalized.flags,
	});
}
