// SPDX-License-Identifier: AGPL-3.0-or-later

import Permission from '@app/features/permissions/state/Permission';
import * as ModalCommands from '@app/features/ui/commands/ModalCommands';
import userProfileModalStyles from '@app/features/user/components/modals/UserProfileModal.module.css';
// import {UserNoteEditor} from '@app/features/user/components/modals/user_profile_modal/UserNoteEditor'; // xmppcord: unused
import type {ProfileContentProps} from '@app/features/user/components/modals/user_profile_modal/UserProfileModalShared';
// import {UserProfileMembershipInfo} from '@app/features/user/components/popouts/UserProfileShared'; // xmppcord: unused
import {
	UserProfileBio,
	UserProfileConnections,
	UserProfileRoles,
	UserProfileTimezoneInfo,
} from '@app/features/user/components/popouts/UserProfileShared';
import {VoiceActivitySection} from '@app/features/user/components/profile/VoiceActivitySection';
import {resolveProfileGuildMembership} from '@app/features/user/utils/ProfileGuildMembership';
import {Permissions} from '@fluxer/constants/src/ChannelConstants';
import {observer} from 'mobx-react-lite';
import type React from 'react';
import {useCallback} from 'react';

export const ProfileContent: React.FC<ProfileContentProps> = observer(({profile, user}) => {
	const membership = resolveProfileGuildMembership(profile);
	const canManageRoles = Permission.can(Permissions.MANAGE_ROLES, {guildId: profile?.guild?.id});
	const handleNavigate = useCallback(() => {
		ModalCommands.pop();
	}, []);
	return (
		<div className={userProfileModalStyles.profileContent} data-flx="user.user-profile-modal.profile-content.div">
			<div
				className={userProfileModalStyles.profileContentHeader}
				data-flx="user.user-profile-modal.profile-content.div--2"
			>
				<VoiceActivitySection
					userId={user.id}
					onNavigate={handleNavigate}
					showAllActivities={true}
					data-flx="user.user-profile-modal.profile-content.voice-activity-section"
				/>
				<UserProfileBio profile={profile} data-flx="user.user-profile-modal.profile-content.user-profile-bio" />
				<UserProfileTimezoneInfo
					profile={profile}
					data-flx="user.user-profile-modal.profile-content.user-profile-timezone-info"
				/>
				{/* xmppcord: nobody knows when an account was made, the date was not true
					<UserProfileMembershipInfo
						profile={profile}
						user={user}
						data-flx="user.user-profile-modal.profile-content.user-profile-membership-info"
					/> */}
				<UserProfileRoles
					profile={profile}
					user={user}
					memberRoles={[...membership.roles]}
					canManageRoles={canManageRoles}
					data-flx="user.user-profile-modal.profile-content.user-profile-roles"
				/>
				<UserProfileConnections
					profile={profile}
					variant="cards"
					data-flx="user.user-profile-modal.profile-content.user-profile-connections"
				/>
				{/* xmppcord: no notes over xmpp
					<UserNoteEditor
						userId={user.id}
						initialNote={userNote}
						autoFocus={autoFocusNote}
						noteRef={noteRef}
						data-flx="user.user-profile-modal.profile-content.user-note-editor"
					/> */}
			</div>
		</div>
	);
});
