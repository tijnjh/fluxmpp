// SPDX-License-Identifier: AGPL-3.0-or-later

import Users from '@app/features/user/state/Users';
import * as NicknameUtils from '@app/features/user/utils/NicknameUtils';
import {userIdOf} from '@app/xmpp/Ids';
import {localOf} from '@app/xmpp/Jid';

/** someone by their address. a member of a room that was never online is no user yet */
export function personOf(jid: string) {
	const user = Users.getUser(userIdOf(jid));
	return {jid, user, name: user ? NicknameUtils.getNickname(user, null) : localOf(jid)};
}
