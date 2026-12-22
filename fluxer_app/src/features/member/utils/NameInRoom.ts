// SPDX-License-Identifier: AGPL-3.0-or-later

import GuildMembers from '@app/features/member/state/GuildMembers';
import type {User} from '@app/features/user/models/User';
import * as NicknameUtils from '@app/features/user/utils/NicknameUtils';

/** the nickname of someone in a room, which is what their app looks for in a message, and not the name you gave them */
export function nameInRoom(guildId: string | null | undefined, user: User): string {
	const member = guildId ? GuildMembers.getMember(guildId, user.id) : null;
	return member?.nick || NicknameUtils.getNickname(user, null);
}
