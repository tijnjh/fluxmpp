// SPDX-License-Identifier: AGPL-3.0-or-later

import {Routes} from '@app/app/Routes';
import Accessibility from '@app/features/accessibility/state/Accessibility';
// import {showDmActionErrorModal} from '@app/features/app/components/alerts/DmActionErrorModal'; // fluxmpp: unused
// import {showGenericErrorModal} from '@app/features/app/components/alerts/GenericErrorModalCommands'; // fluxmpp: unused
// import RuntimeConfig from '@app/features/app/state/RuntimeConfig'; // fluxmpp: unused
import Authentication from '@app/features/auth/state/Authentication';
// import * as PrivateChannelCommands from '@app/features/channel/commands/PrivateChannelCommands'; // fluxmpp: unused
// import {showCloseDMConfirmation} from '@app/features/channel/components/alerts/CloseDMConfirmation'; // fluxmpp: unused
import {EditGroupModal} from '@app/features/channel/components/modals/EditGroupModal';
import {GroupInvitesModal} from '@app/features/channel/components/modals/GroupInvitesModal';
// import {useDeleteMyMessagesInChannel} from '@app/features/channel/hooks/useDeleteMyMessagesInChannel'; // fluxmpp: unused
import type {Channel} from '@app/features/channel/models/Channel';
// import {CLOSE_DM_DESCRIPTOR} from '@app/features/channel/utils/ChannelMessageDescriptors'; // fluxmpp: unused
// import {DELETE_MY_MESSAGES_DESCRIPTOR} from '@app/features/channel/utils/ChannelMessageDescriptors'; // fluxmpp: unused
// import {INVITE_TO_COMMUNITY_DESCRIPTOR} from '@app/features/channel/utils/ChannelMessageDescriptors'; // fluxmpp: unused
// import {LEAVE_GROUP_DESCRIPTOR} from '@app/features/channel/utils/ChannelMessageDescriptors'; // fluxmpp: unused
// import {PIN_DM_DESCRIPTOR} from '@app/features/channel/utils/ChannelMessageDescriptors'; // fluxmpp: unused
// import {PIN_GROUP_DM_DESCRIPTOR} from '@app/features/channel/utils/ChannelMessageDescriptors'; // fluxmpp: unused
// import {UNPIN_DM_DESCRIPTOR} from '@app/features/channel/utils/ChannelMessageDescriptors'; // fluxmpp: unused
// import {UNPIN_GROUP_DM_DESCRIPTOR} from '@app/features/channel/utils/ChannelMessageDescriptors'; // fluxmpp: unused
import {
	MUTE_CONVERSATION_DESCRIPTOR,
	UNMUTE_CONVERSATION_DESCRIPTOR,
} from '@app/features/channel/utils/ChannelMessageDescriptors';
import {isLocationTabsActive} from '@app/features/desktop_tabs/state/DesktopTabsMode';
import {
	CHANNEL_RECORD_DESCRIPTOR,
	RecordDebugModal,
	USER_RECORD_DESCRIPTOR,
} from '@app/features/devtools/components/debug/RecordDebugModal';

import {encryptionKeysItems} from '@app/features/encryption/EncryptionKeysUtils';
import {
	addToFavoriteChannelsDescriptor,
	removeFromFavoriteChannelsDescriptor,
} from '@app/features/favorites/utils/FavoriteChannelsLabels';
// import {useLeaveGroup} from '@app/features/guild/hooks/useLeaveGroup'; // fluxmpp: unused
// import type {Guild} from '@app/features/guild/models/Guild'; // fluxmpp: unused
// import Guilds from '@app/features/guild/state/Guilds'; // fluxmpp: unused
// import {ADD_NOTE_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors'; // fluxmpp: unused
// import {CHANGE_FRIEND_NICKNAME_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors'; // fluxmpp: unused
// import {COPY_CHANNEL_ID_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors'; // fluxmpp: unused
// import {COPY_USER_ID_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors'; // fluxmpp: unused
// import {PINNED_DM_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors'; // fluxmpp: unused
// import {SOMETHING_WENT_WRONG_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors'; // fluxmpp: unused
// import {UNPINNED_DM_DESCRIPTOR} from '@app/features/i18n/utils/CommonMessageDescriptors'; // fluxmpp: unused
import {
	ADDED_TO_FAVORITES_TOAST_DESCRIPTOR,
	CHANNEL_DEBUG_DESCRIPTOR,
	DEBUG_CHANNEL_DESCRIPTOR,
	DEBUG_USER_DESCRIPTOR,
	EDIT_GROUP_DESCRIPTOR,
	INVITES_DESCRIPTOR,
	MARK_AS_READ_DESCRIPTOR,
	REMOVED_FROM_FAVORITES_TOAST_DESCRIPTOR,
	USER_DEBUG_DESCRIPTOR,
	VIEW_PROFILE_DESCRIPTOR,
} from '@app/features/i18n/utils/CommonMessageDescriptors';
// import * as InviteCommands from '@app/features/invite/commands/InviteCommands'; // fluxmpp: unused
// import * as InviteUtils from '@app/features/invite/utils/InviteUtils'; // fluxmpp: unused
// import GuildMembers from '@app/features/member/state/GuildMembers'; // fluxmpp: unused
// import * as MessageCommands from '@app/features/messaging/commands/MessageCommands'; // fluxmpp: unused
import Favorites from '@app/features/messaging/state/Favorites';
// import {BLOCK_DESCRIPTOR} from '@app/features/moderation/utils/ModerationMessageDescriptors'; // fluxmpp: unused

// import {Logger} from '@app/features/platform/utils/AppLogger'; // fluxmpp: unused
import * as ReadStateCommands from '@app/features/read_state/commands/ReadStateCommands';
import ReadStates from '@app/features/read_state/state/ReadStates';
// import {ChangeFriendNicknameModal} from '@app/features/relationship/components/modals/ChangeFriendNicknameModal'; // fluxmpp: unused
// import Relationships from '@app/features/relationship/state/Relationships'; // fluxmpp: unused
// import * as RelationshipActionUtils from '@app/features/relationship/utils/RelationshipActionUtils'; // fluxmpp: unused
// import {
// 	ACCEPT_FRIEND_REQUEST_DESCRIPTOR,
// 	ADD_FRIEND_DESCRIPTOR,
// 	REMOVE_FRIEND_DESCRIPTOR,
// 	UNBLOCK_USER_ACTION_DESCRIPTOR,
// } from '@app/features/relationship/utils/RelationshipMessageDescriptors'; // fluxmpp: unused
// import {AcceptFriendRequestIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {AddNoteIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {BlockUserIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {CloseDMIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {CopyIdIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {DeleteIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {EditIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {InviteToCommunityIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {LeaveIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {PinIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {RemoveFriendIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {SendFriendRequestIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {SendInviteToCommunityIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
// import {VoiceCallIcon} from '@app/features/ui/action_menu/ContextMenuIcons'; // fluxmpp: unused
import {
	DebugIcon,
	EditGroupIcon,
	FavoriteIcon,
	GroupInvitesIcon,
	MarkAsReadIcon,
	MuteIcon,
	ViewProfileIcon,
} from '@app/features/ui/action_menu/ContextMenuIcons';
import {openInNewTabMenuItem} from '@app/features/ui/action_menu/items/OpenInNewTabMenuData';
// import {
// 	CHANNEL_ID_COPIED_DESCRIPTOR,
// 	FAILED_TO_PIN_DM_DESCRIPTOR,
// 	FAILED_TO_PIN_GROUP_DM_DESCRIPTOR,
// 	FAILED_TO_UNPIN_DM_DESCRIPTOR,
// 	FAILED_TO_UNPIN_GROUP_DM_DESCRIPTOR,
// 	INVITE_SENT_FOR_DESCRIPTOR,
// 	PINNED_GROUP_DM_DESCRIPTOR,
// 	UNPINNED_GROUP_DM_DESCRIPTOR,
// 	USER_ID_COPIED_DESCRIPTOR,
// } from '@app/features/ui/action_menu/items/dm_menu_data/shared'; // fluxmpp: unused
// import {
// 	beginInviteToCommunityGuard,
// 	getInviteToCommunityGuardKey,
// 	scheduleInviteToCommunityGuardRelease,
// } from '@app/features/ui/action_menu/items/InviteToCommunityGuard'; // fluxmpp: unused
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import {modal} from '@app/features/ui/commands/ModalCommands';
// import * as TextCopyCommands from '@app/features/ui/commands/TextCopyCommands'; // fluxmpp: unused
import * as ToastCommands from '@app/features/ui/commands/ToastCommands';
// import type {MenuSubmenuItemType} from '@app/features/ui/menu_bottom_sheet/MenuBottomSheet'; // fluxmpp: unused
import type {MenuGroupType, MenuItemType} from '@app/features/ui/menu_bottom_sheet/MenuBottomSheet';
import * as UserProfileCommands from '@app/features/user/commands/UserProfileCommands';
import type {User} from '@app/features/user/models/User';
import UserGuildSettings from '@app/features/user/state/UserGuildSettings';
import UserSettings from '@app/features/user/state/UserSettings';
// import Users from '@app/features/user/state/Users'; // fluxmpp: unused
// import {canPerform} from '@app/features/user/utils/AccountGates'; // fluxmpp: unused
// import * as NicknameUtils from '@app/features/user/utils/NicknameUtils'; // fluxmpp: unused
// import * as CallUtils from '@app/features/voice/utils/CallUtils'; // fluxmpp: unused
// import {hasActiveDirectCallWithUser} from '@app/features/voice/utils/PrivateCallMenuUtils'; // fluxmpp: unused
// import {VOICE_CALL_DESCRIPTOR} from '@app/features/voice/utils/VoiceMessageDescriptors'; // fluxmpp: unused
import {getMutedText} from '@app/lib/overlay/OverlayContextMenu';
// import {TierGatedActions} from '@fluxer/constants/src/AccountTierConstants'; // fluxmpp: unused
import {ME} from '@fluxer/constants/src/AppConstants';
import {ChannelTypes} from '@fluxer/constants/src/ChannelConstants';
// import {RelationshipTypes} from '@fluxer/constants/src/UserConstants'; // fluxmpp: unused
// import {PublicUserFlags} from '@fluxer/constants/src/UserConstants'; // fluxmpp: unused
// import type {Invite} from '@fluxer/schema/src/domains/invite/InviteSchemas'; // fluxmpp: unused
// import {fromTimestamp} from '@fluxer/snowflake/src/SnowflakeUtils'; // fluxmpp: unused
// import type {I18n, MessageDescriptor} from '@lingui/core'; // fluxmpp: unused
import {useLingui} from '@lingui/react/macro';
import {useCallback, useMemo} from 'react';

// const logger = new Logger('DMMenuData'); // fluxmpp: unused

// function showDmMenuErrorModal(i18n: I18n, message: MessageDescriptor): void {
// 	showGenericErrorModal({
// 		title: () => i18n._(SOMETHING_WENT_WRONG_DESCRIPTOR),
// 		message: () => i18n._(message),
// 		dataFlx: 'ui.dm-menu-data.error-modal',
// 	});
// } // fluxmpp: unused

// interface InviteCandidate {
// 	guild: Guild;
// 	channelId: string;
// } // fluxmpp: unused

// const getDefaultInviteChannelId = (guildId: string): string | null => {
// 	return InviteUtils.getDefaultCommunityInviteChannelId(guildId) ?? null;
// }; // fluxmpp: unused

export interface DMMenuDataOptions {
	onClose: () => void;
	onOpenMuteSheet?: () => void;
	preserveInitialMarkAsReadVisibility?: boolean;
}

export interface DMMenuData {
	groups: Array<MenuGroupType>;
	isMuted: boolean;
	mutedText: string | null;
}

export function useDMMenuData(
	channel: Channel,
	recipient: User | null | undefined,
	options: DMMenuDataOptions,
): DMMenuData {
	const {i18n} = useLingui();
	const {onClose, onOpenMuteSheet, preserveInitialMarkAsReadVisibility = false} = options;
	// const leaveGroup = useLeaveGroup(); // fluxmpp: unused
	// const deleteMyMessagesInChannel = useDeleteMyMessagesInChannel(); // fluxmpp: unused
	const isGroupDM = channel.type === ChannelTypes.GROUP_DM;
	const currentUserId = Authentication.currentUserId;
	const isOwner = isGroupDM && channel.ownerId === currentUserId;
	const developerMode = UserSettings.developerMode;
	const channelOverride = UserGuildSettings.getChannelOverride(null, channel.id);
	const isMuted = channelOverride?.muted ?? false;
	const muteConfig = channelOverride?.mute_config;
	const mutedText = getMutedText(isMuted, muteConfig);
	const initialHasUnread = useMemo(() => ReadStates.hasUnread(channel.id), [channel.id]);
	const showMarkAsReadItem = preserveInitialMarkAsReadVisibility ? initialHasUnread : ReadStates.hasUnread(channel.id);
	const isFavorited = !!Favorites.getChannel(channel.id);
	// const isRecipientBot = recipient?.bot; // fluxmpp: unused
	// const recipientFlags = recipient?.flags ?? 0; // fluxmpp: unused
	// const isFriendlyBot = Boolean(
	// 	isRecipientBot && (recipientFlags & PublicUserFlags.FRIENDLY_BOT) === PublicUserFlags.FRIENDLY_BOT,
	// ); // fluxmpp: unused
	// const relationship = recipient ? Relationships.getRelationship(recipient.id) : null; // fluxmpp: unused
	// const relationshipType = relationship?.type; // fluxmpp: unused
	// const canSendFriendRequest = canPerform(Users.currentUser, TierGatedActions.FRIEND_REQUEST).allowed; // fluxmpp: unused
	// const friendsDisabled = RuntimeConfig.friendsDisabled; // fluxmpp: unused
	// const isRecipientSystem = recipient?.system ?? false; // fluxmpp: unused
	// const restrictRecipientActions = isRecipientSystem; // fluxmpp: unused
	// const hasActiveDirectCall = recipient ? hasActiveDirectCallWithUser(recipient.id) : false; // fluxmpp: unused
	// const invitableCommunities = useMemo(() => {
	// 	if (!recipient || isRecipientBot) return [];
	// 	return Guilds.getGuilds()
	// 		.filter((guild) => !GuildMembers.getMember(guild.id, recipient.id))
	// 		.map((guild): InviteCandidate | null => {
	// 			const channelId = getDefaultInviteChannelId(guild.id);
	// 			return channelId ? {guild, channelId} : null;
	// 		})
	// 		.filter((candidate): candidate is InviteCandidate => candidate !== null)
	// 		.sort((a, b) => a.guild.name.localeCompare(b.guild.name));
	// }, [recipient, isRecipientBot]); // fluxmpp: unused
	const handleMarkAsRead = useCallback(() => {
		ReadStateCommands.ack(channel.id, true, true);
		onClose();
	}, [channel.id, onClose]);
	const handleToggleFavorite = useCallback(() => {
		onClose();
		if (isFavorited) {
			Favorites.removeChannel(channel.id);
			ToastCommands.createToast({type: 'success', children: i18n._(REMOVED_FROM_FAVORITES_TOAST_DESCRIPTOR)});
		} else {
			Favorites.addChannel(channel.id, ME, null);
			ToastCommands.createToast({type: 'success', children: i18n._(ADDED_TO_FAVORITES_TOAST_DESCRIPTOR)});
		}
	}, [channel.id, isFavorited, onClose]);
	const handleViewProfile = useCallback(() => {
		if (!recipient) return;
		ModalCommands.runAfterBottomSheetClose(onClose, () => UserProfileCommands.openUserProfile(recipient.id));
	}, [recipient, onClose]);
	// const handleStartVoiceCall = useCallback(async () => {
	// 	if (!recipient) return;
	// 	ModalCommands.runAfterBottomSheetClose(onClose, () => {
	// 		void (async () => {
	// 			try {
	// 				const channelId = await PrivateChannelCommands.ensureDMChannel(recipient.id);
	// 				await CallUtils.requestStartCall(i18n, channelId, {kind: 'voice'});
	// 			} catch (error) {
	// 				logger.error('Failed to start voice call:', error);
	// 			}
	// 		})();
	// 	});
	// }, [i18n, recipient, onClose]); // fluxmpp: unused
	// const handleAddNote = useCallback(() => {
	// 	if (!recipient) return;
	// 	ModalCommands.runAfterBottomSheetClose(onClose, () =>
	// 		UserProfileCommands.openUserProfile(recipient.id, undefined, true),
	// 	);
	// }, [recipient, onClose]); // fluxmpp: unused
	// const handleChangeFriendNickname = useCallback(() => {
	// 	if (!recipient) return;
	// 	ModalCommands.pushAfterBottomSheetClose(
	// 		onClose,
	// 		modal(() => (
	// 			<ChangeFriendNicknameModal
	// 				user={recipient}
	// 				data-flx="ui.action-menu.items.dm-menu-data.handle-change-friend-nickname.change-friend-nickname-modal"
	// 			/>
	// 		)),
	// 	);
	// }, [recipient, onClose]); // fluxmpp: unused
	// const handleInviteToCommunity = useCallback(
	// 	async (guildId: string, channelId: string, guildName: string) => {
	// 		if (!recipient) return;
	// 		const guardKey = getInviteToCommunityGuardKey(recipient.id, guildId, channelId);
	// 		if (!beginInviteToCommunityGuard(guardKey)) return;
	// 		onClose();
	// 		try {
	// 			let invite: Invite;
	// 			let inviteUrl: string;
	// 			const inviteCapability = InviteUtils.getInviteCapability(channelId, guildId);
	// 			if (inviteCapability.useVanityUrl && inviteCapability.vanityUrlCode) {
	// 				inviteUrl = InviteUtils.getVanityInviteUrl(inviteCapability.vanityUrlCode);
	// 			} else {
	// 				try {
	// 					invite = await InviteCommands.create(channelId);
	// 				} catch {
	// 					return;
	// 				}
	// 				inviteUrl = `${RuntimeConfig.inviteEndpoint}/${invite.code}`;
	// 			}
	// 			const dmChannelId = await PrivateChannelCommands.ensureDMChannel(recipient.id);
	// 			try {
	// 				const result = await MessageCommands.send(dmChannelId, {
	// 					content: inviteUrl,
	// 					nonce: fromTimestamp(Date.now()),
	// 				});
	// 				if (result) {
	// 					ToastCommands.createToast({
	// 						type: 'success',
	// 						children: i18n._(INVITE_SENT_FOR_DESCRIPTOR, {guildName}),
	// 					});
	// 				}
	// 			} catch (error) {
	// 				logger.error('Failed to send community invite:', error);
	// 				showDmActionErrorModal(error);
	// 			}
	// 		} finally {
	// 			scheduleInviteToCommunityGuardRelease(guardKey);
	// 		}
	// 	},
	// 	[recipient, onClose],
	// ); // fluxmpp: unused
	// const handleSendFriendRequest = useCallback(() => {
	// 	if (!recipient) return;
	// 	RelationshipActionUtils.sendFriendRequest(i18n, recipient.id);
	// 	onClose();
	// }, [recipient, i18n, onClose]); // fluxmpp: unused
	// const handleAcceptFriendRequest = useCallback(
	// 	(event?: {shiftKey?: boolean}) => {
	// 		if (!recipient) return;
	// 		ModalCommands.runAfterBottomSheetClose(onClose, () =>
	// 			RelationshipActionUtils.showAcceptFriendRequestConfirmation(i18n, recipient, {
	// 				bypassConfirm: RelationshipActionUtils.shouldBypassRelationshipConfirmation(event),
	// 				showShiftBypassConfirmationTip: true,
	// 			}),
	// 		);
	// 	},
	// 	[recipient, i18n, onClose],
	// ); // fluxmpp: unused
	// const handleRemoveFriend = useCallback(
	// 	(event?: {shiftKey?: boolean}) => {
	// 		if (!recipient) return;
	// 		ModalCommands.runAfterBottomSheetClose(onClose, () =>
	// 			RelationshipActionUtils.showRemoveFriendConfirmation(i18n, recipient, {
	// 				bypassConfirm: RelationshipActionUtils.shouldBypassRelationshipConfirmation(event),
	// 				showShiftBypassConfirmationTip: true,
	// 			}),
	// 		);
	// 	},
	// 	[recipient, i18n, onClose],
	// ); // fluxmpp: unused
	// const handleBlockUser = useCallback(
	// 	(event?: {shiftKey?: boolean}) => {
	// 		if (!recipient) return;
	// 		ModalCommands.runAfterBottomSheetClose(onClose, () =>
	// 			RelationshipActionUtils.showBlockUserConfirmation(i18n, recipient, {
	// 				bypassConfirm: RelationshipActionUtils.shouldBypassRelationshipConfirmation(event),
	// 				showShiftBypassConfirmationTip: true,
	// 			}),
	// 		);
	// 	},
	// 	[recipient, i18n, onClose],
	// ); // fluxmpp: unused
	// const handleUnblockUser = useCallback(
	// 	(event?: {shiftKey?: boolean}) => {
	// 		if (!recipient) return;
	// 		ModalCommands.runAfterBottomSheetClose(onClose, () =>
	// 			RelationshipActionUtils.showUnblockUserConfirmation(i18n, recipient, {
	// 				bypassConfirm: RelationshipActionUtils.shouldBypassRelationshipConfirmation(event),
	// 				showShiftBypassConfirmationTip: true,
	// 			}),
	// 		);
	// 	},
	// 	[recipient, i18n, onClose],
	// ); // fluxmpp: unused
	// const handleCloseDM = useCallback(() => {
	// 	showCloseDMConfirmation({
	// 		i18n,
	// 		channelId: channel.id,
	// 		displayName: recipient ? NicknameUtils.getNickname(recipient, null) : '',
	// 		beforeOpen: onClose,
	// 	});
	// }, [channel.id, i18n, recipient, onClose]); // fluxmpp: unused
	// const handleLeaveGroup = useCallback(() => {
	// 	ModalCommands.runAfterBottomSheetClose(onClose, () => leaveGroup(channel.id));
	// }, [channel.id, leaveGroup, onClose]); // fluxmpp: unused
	// const handleDeleteMyMessagesInChannel = useCallback(() => {
	// 	ModalCommands.runAfterBottomSheetClose(onClose, () => deleteMyMessagesInChannel(channel.id));
	// }, [channel.id, deleteMyMessagesInChannel, onClose]); // fluxmpp: unused
	// const handlePinDM = useCallback(async () => {
	// 	onClose();
	// 	try {
	// 		await PrivateChannelCommands.pinDmChannel(channel.id);
	// 		ToastCommands.createToast({
	// 			type: 'success',
	// 			children: isGroupDM ? i18n._(PINNED_GROUP_DM_DESCRIPTOR) : i18n._(PINNED_DM_DESCRIPTOR),
	// 		});
	// 	} catch (error) {
	// 		logger.error('Failed to pin:', error);
	// 		showDmMenuErrorModal(i18n, isGroupDM ? FAILED_TO_PIN_GROUP_DM_DESCRIPTOR : FAILED_TO_PIN_DM_DESCRIPTOR);
	// 	}
	// }, [channel.id, isGroupDM, onClose]); // fluxmpp: unused
	// const handleUnpinDM = useCallback(async () => {
	// 	onClose();
	// 	try {
	// 		await PrivateChannelCommands.unpinDmChannel(channel.id);
	// 		ToastCommands.createToast({
	// 			type: 'success',
	// 			children: isGroupDM ? i18n._(UNPINNED_GROUP_DM_DESCRIPTOR) : i18n._(UNPINNED_DM_DESCRIPTOR),
	// 		});
	// 	} catch (error) {
	// 		logger.error('Failed to unpin:', error);
	// 		showDmMenuErrorModal(i18n, isGroupDM ? FAILED_TO_UNPIN_GROUP_DM_DESCRIPTOR : FAILED_TO_UNPIN_DM_DESCRIPTOR);
	// 	}
	// }, [channel.id, isGroupDM, onClose]); // fluxmpp: unused
	const handleEditGroup = useCallback(() => {
		ModalCommands.pushAfterBottomSheetClose(
			onClose,
			modal(() => (
				<EditGroupModal
					channelId={channel.id}
					data-flx="ui.action-menu.items.dm-menu-data.handle-edit-group.edit-group-modal"
				/>
			)),
		);
	}, [channel.id, onClose]);
	const handleShowInvites = useCallback(() => {
		ModalCommands.pushAfterBottomSheetClose(
			onClose,
			modal(() => (
				<GroupInvitesModal
					channelId={channel.id}
					data-flx="ui.action-menu.items.dm-menu-data.handle-show-invites.group-invites-modal"
				/>
			)),
		);
	}, [channel.id, onClose]);
	// 	const handleCopyChannelId = useCallback(async () => {
	// 		await TextCopyCommands.copy(i18n, channel.id, true);
	// 		ToastCommands.createToast({
	// 			type: 'success',
	// 			children: i18n._(CHANNEL_ID_COPIED_DESCRIPTOR),
	// 		});
	// 		onClose();
	// 	}, [channel.id, i18n, onClose]);
	// 	const handleCopyUserId = useCallback(async () => {
	// 		if (!recipient) return;
	// 		await TextCopyCommands.copy(i18n, recipient.id, true);
	// 		ToastCommands.createToast({
	// 			type: 'success',
	// 			children: i18n._(USER_ID_COPIED_DESCRIPTOR),
	// 		});
	// 		onClose();
	// 	}, [recipient, i18n, onClose]);
	// 	const handleOpenUserInAdminPanel = useCallback(() => {
	// 		if (!recipient) return;
	// 		onClose();
	// 		openUserInAdminPanel(recipient.id);
	// 	}, [recipient, onClose]); // fluxmpp: unused
	const handleDebugUser = useCallback(() => {
		if (!recipient) return;
		ModalCommands.pushAfterBottomSheetClose(
			onClose,
			modal(() => (
				<RecordDebugModal
					label={i18n._(USER_RECORD_DESCRIPTOR)}
					title={i18n._(USER_DEBUG_DESCRIPTOR)}
					record={recipient}
					data-flx="ui.action-menu.items.dm-menu-data.handle-debug-user.user-debug-modal"
				/>
			)),
		);
	}, [recipient, onClose]);
	const handleDebugChannel = useCallback(() => {
		ModalCommands.pushAfterBottomSheetClose(
			onClose,
			modal(() => (
				<RecordDebugModal
					label={i18n._(CHANNEL_RECORD_DESCRIPTOR)}
					title={i18n._(CHANNEL_DEBUG_DESCRIPTOR)}
					record={channel}
					data-flx="ui.action-menu.items.dm-menu-data.handle-debug-channel.channel-debug-modal"
				/>
			)),
		);
	}, [channel, onClose]);
	const newTabRoute = isLocationTabsActive() ? Routes.dmChannel(channel.id) : null;
	const groups = useMemo(() => {
		const menuGroups: Array<MenuGroupType> = [];
		const openItems: Array<MenuItemType> = [];
		if (showMarkAsReadItem) {
			openItems.push({
				icon: <MarkAsReadIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.mark-as-read-icon" />,
				label: i18n._(MARK_AS_READ_DESCRIPTOR),
				onClick: handleMarkAsRead,
			});
		}
		const newTabItem = openInNewTabMenuItem(i18n, newTabRoute, onClose);
		if (newTabItem !== null) openItems.push(newTabItem);
		if (openItems.length > 0) menuGroups.push({items: openItems});
		if (Accessibility.showFavorites) {
			menuGroups.push({
				items: [
					{
						icon: <FavoriteIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.favorite-icon" />,
						label: isFavorited
							? i18n._(removeFromFavoriteChannelsDescriptor())
							: i18n._(addToFavoriteChannelsDescriptor()),
						onClick: handleToggleFavorite,
					},
				],
			});
		}
		if (recipient && !isGroupDM) {
			const recipientItems: Array<MenuItemType> = [
				{
					icon: <ViewProfileIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.view-profile-icon" />,
					label: i18n._(VIEW_PROFILE_DESCRIPTOR),
					onClick: handleViewProfile,
				},
			];
			// fluxmpp: no calls over xmpp
			// if (!restrictRecipientActions && !isRecipientBot && !hasActiveDirectCall) {
			// 	recipientItems.push({
			// 		icon: <VoiceCallIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.voice-call-icon" />,
			// 		label: i18n._(VOICE_CALL_DESCRIPTOR),
			// 		onClick: handleStartVoiceCall,
			// 	});
			// }
			// fluxmpp: no notes over xmpp
			// if (!restrictRecipientActions) {
			// 	recipientItems.push({
			// 		icon: <AddNoteIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.add-note-icon" />,
			// 		label: i18n._(ADD_NOTE_DESCRIPTOR),
			// 		onClick: handleAddNote,
			// 	});
			// }
			// fluxmpp: no nicknames for contacts over xmpp
			// if (!restrictRecipientActions && !friendsDisabled && relationshipType === RelationshipTypes.FRIEND) {
			// 	recipientItems.push({
			// 		icon: <EditIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.edit-icon" />,
			// 		label: i18n._(CHANGE_FRIEND_NICKNAME_DESCRIPTOR),
			// 		onClick: handleChangeFriendNickname,
			// 	});
			// }
			recipientItems.push(...encryptionKeysItems(i18n, recipient.id, onClose));
			menuGroups.push({items: recipientItems});
		}
		if (onOpenMuteSheet) {
			menuGroups.push({
				items: [
					{
						icon: <MuteIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.mute-icon" />,
						label: i18n._(isMuted ? UNMUTE_CONVERSATION_DESCRIPTOR : MUTE_CONVERSATION_DESCRIPTOR),
						hint: mutedText || undefined,
						onClick: onOpenMuteSheet,
					},
				],
			});
		}
		const groupActionsItems: Array<MenuItemType> = [];
		if (isGroupDM) {
			groupActionsItems.push({
				icon: <EditGroupIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.edit-group-icon" />,
				label: i18n._(EDIT_GROUP_DESCRIPTOR),
				onClick: handleEditGroup,
			});
			if (isOwner) {
				groupActionsItems.push({
					icon: <GroupInvitesIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.group-invites-icon" />,
					label: i18n._(INVITES_DESCRIPTOR),
					onClick: handleShowInvites,
				});
			}
		}
		// fluxmpp: chats can not be pinned over xmpp
		// groupActionsItems.push(
		// 	channel.isPinned
		// 		? {
		// 				icon: <PinIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.pin-icon" />,
		// 				label: isGroupDM ? i18n._(UNPIN_GROUP_DM_DESCRIPTOR) : i18n._(UNPIN_DM_DESCRIPTOR),
		// 				onClick: handleUnpinDM,
		// 			}
		// 		: {
		// 				icon: <PinIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.pin-icon--2" />,
		// 				label: isGroupDM ? i18n._(PIN_GROUP_DM_DESCRIPTOR) : i18n._(PIN_DM_DESCRIPTOR),
		// 				onClick: handlePinDM,
		// 			},
		// );
		if (groupActionsItems.length > 0) menuGroups.push({items: groupActionsItems});
		// fluxmpp: no invites over xmpp, and contacts can not be changed or blocked here
		// if (recipient && !isGroupDM && !restrictRecipientActions && (!isRecipientBot || isFriendlyBot)) {
		// 	const relationshipItems: Array<MenuItemType | MenuSubmenuItemType> = [];
		// 	if (invitableCommunities.length > 0) {
		// 		const submenuItems: Array<MenuItemType> = invitableCommunities.map(({guild, channelId}) => ({
		// 			icon: (
		// 				<SendInviteToCommunityIcon
		// 					size={20}
		// 					data-flx="ui.action-menu.items.dm-menu-data.submenu-items.send-invite-to-community-icon"
		// 				/>
		// 			),
		// 			label: guild.name,
		// 			onClick: () => handleInviteToCommunity(guild.id, channelId, guild.name),
		// 		}));
		// 		relationshipItems.push({
		// 			icon: (
		// 				<InviteToCommunityIcon
		// 					size={20}
		// 					data-flx="ui.action-menu.items.dm-menu-data.groups.invite-to-community-icon"
		// 				/>
		// 			),
		// 			label: i18n._(INVITE_TO_COMMUNITY_DESCRIPTOR),
		// 			items: submenuItems,
		// 		});
		// 	}
		// 	if (!friendsDisabled) {
		// 		if (relationshipType === RelationshipTypes.FRIEND) {
		// 			relationshipItems.push({
		// 				icon: <RemoveFriendIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.remove-friend-icon" />,
		// 				label: i18n._(REMOVE_FRIEND_DESCRIPTOR),
		// 				onClick: handleRemoveFriend,
		// 				danger: true,
		// 			});
		// 		} else if (relationshipType === RelationshipTypes.INCOMING_REQUEST) {
		// 			relationshipItems.push({
		// 				icon: (
		// 					<AcceptFriendRequestIcon
		// 						size={20}
		// 						data-flx="ui.action-menu.items.dm-menu-data.groups.accept-friend-request-icon"
		// 					/>
		// 				),
		// 				label: i18n._(ACCEPT_FRIEND_REQUEST_DESCRIPTOR),
		// 				onClick: handleAcceptFriendRequest,
		// 			});
		// 		} else if (
		// 			relationshipType !== RelationshipTypes.OUTGOING_REQUEST &&
		// 			relationshipType !== RelationshipTypes.BLOCKED &&
		// 			canSendFriendRequest
		// 		) {
		// 			relationshipItems.push({
		// 				icon: (
		// 					<SendFriendRequestIcon
		// 						size={20}
		// 						data-flx="ui.action-menu.items.dm-menu-data.groups.send-friend-request-icon"
		// 					/>
		// 				),
		// 				label: i18n._(ADD_FRIEND_DESCRIPTOR),
		// 				onClick: handleSendFriendRequest,
		// 			});
		// 		}
		// 	}
		// 	if (relationshipType === RelationshipTypes.BLOCKED) {
		// 		relationshipItems.push({
		// 			icon: <BlockUserIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.block-user-icon" />,
		// 			label: i18n._(UNBLOCK_USER_ACTION_DESCRIPTOR),
		// 			onClick: handleUnblockUser,
		// 		});
		// 	} else {
		// 		relationshipItems.push({
		// 			icon: <BlockUserIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.block-user-icon--2" />,
		// 			label: i18n._(BLOCK_DESCRIPTOR),
		// 			onClick: handleBlockUser,
		// 			danger: true,
		// 		});
		// 	}
		// 	if (relationshipItems.length > 0) {
		// 		menuGroups.push({items: relationshipItems});
		// 	}
		// }
		// fluxmpp: a sent message can not be deleted over xmpp, and a chat can not be closed over xmpp
		// const closeItems: Array<MenuItemType> = [
		// 	{
		// 		icon: <DeleteIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.delete-icon" />,
		// 		label: i18n._(DELETE_MY_MESSAGES_DESCRIPTOR),
		// 		onClick: handleDeleteMyMessagesInChannel,
		// 		danger: true,
		// 	},
		// 	isGroupDM
		// 		? {
		// 				icon: <LeaveIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.leave-icon" />,
		// 				label: i18n._(LEAVE_GROUP_DESCRIPTOR),
		// 				onClick: handleLeaveGroup,
		// 				danger: true,
		// 			}
		// 		: {
		// 				icon: <CloseDMIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.close-dm-icon" />,
		// 				label: i18n._(CLOSE_DM_DESCRIPTOR),
		// 				onClick: handleCloseDM,
		// 				danger: true,
		// 			},
		// ];
		// fluxmpp: a chat can not be closed over xmpp
		// menuGroups.push({items: closeItems});
		const advancedItems: Array<MenuItemType> = [];
		if (developerMode && recipient) {
			advancedItems.push({
				icon: <DebugIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.debug-icon" />,
				label: i18n._(DEBUG_USER_DESCRIPTOR),
				onClick: handleDebugUser,
			});
		}
		if (developerMode) {
			advancedItems.push({
				icon: <DebugIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.debug-icon--2" />,
				label: i18n._(DEBUG_CHANNEL_DESCRIPTOR),
				onClick: handleDebugChannel,
			});
		}
		if (advancedItems.length > 0) {
			menuGroups.push({items: advancedItems});
		}
		// fluxmpp: ids mean nothing to others
		// 		const copyItems: Array<MenuItemType> = [];
		// 		if (recipient) {
		// 			copyItems.push({
		// 				icon: <CopyIdIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.copy-id-icon" />,
		// 				label: i18n._(COPY_USER_ID_DESCRIPTOR),
		// 				onClick: handleCopyUserId,
		// 			});
		// 			if (canOpenUsersInAdminPanel()) {
		// 				copyItems.push({
		// 					icon: <OpenLinkIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.open-link-icon" />,
		// 					label: i18n._(OPEN_IN_ADMIN_PANEL_DESCRIPTOR),
		// 					onClick: handleOpenUserInAdminPanel,
		// 				});
		// 			}
		// 		}
		// 		copyItems.push({
		// 			icon: <CopyIdIcon size={20} data-flx="ui.action-menu.items.dm-menu-data.groups.copy-id-icon--2" />,
		// 			label: i18n._(COPY_CHANNEL_ID_DESCRIPTOR),
		// 			onClick: handleCopyChannelId,
		// 		});
		// 		menuGroups.push({items: copyItems});
		return menuGroups;
	}, [
		newTabRoute,
		showMarkAsReadItem,
		isFavorited,
		recipient,
		isGroupDM,
		isMuted,
		mutedText,
		onOpenMuteSheet,
		isOwner,
		channel.isPinned,
		developerMode,
		handleMarkAsRead,
		handleToggleFavorite,
		handleViewProfile,
		handleEditGroup,
		handleShowInvites,
		handleDebugUser,
		handleDebugChannel,
	]);
	return {
		groups,

		isMuted,
		mutedText: mutedText ?? null,
	};
}
