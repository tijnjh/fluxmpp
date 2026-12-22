// SPDX-License-Identifier: AGPL-3.0-or-later

import type {SearchableSettingDescriptor} from '@app/features/user/components/settings_utils/search_index/SearchIndexTypes';
import {msg} from '@lingui/core/macro';

const ENCRYPTION_KEYS_DESCRIPTOR = msg({
	message: 'Encryption keys',
	comment: 'Settings search entry label. Names the settings search entry in the settings UI.',
});
const COMPARE_AND_RESET_ENCRYPTION_KEYS_DESCRIPTOR = msg({
	message: 'Compare, turn off, and reset the encryption keys of you and other people',
	comment: 'Settings search entry description. One-line summary of what the settings search entry controls.',
});
const FINGERPRINT_DESCRIPTOR = msg({
	message: 'Fingerprint',
	comment: 'Settings search synonym. Used to match this term when the user types it in the settings search bar.',
});
const TRUST_DESCRIPTOR = msg({
	message: 'Trust',
	comment: 'Settings search synonym. Used to match this term when the user types it in the settings search bar.',
});
const RESET_DESCRIPTOR = msg({
	message: 'Reset',
	comment: 'Settings search synonym. Used to match this term when the user types it in the settings search bar.',
});
const DEVICES_DESCRIPTOR = msg({
	message: 'Devices',
	comment: 'Settings search synonym. Used to match this term when the user types it in the settings search bar.',
});

export const encryptionIndex: Array<SearchableSettingDescriptor> = [
	{
		id: 'encryption-keys',
		tabType: 'encryption',
		label: ENCRYPTION_KEYS_DESCRIPTOR,
		keywords: ['OMEMO', FINGERPRINT_DESCRIPTOR, TRUST_DESCRIPTOR, RESET_DESCRIPTOR, DEVICES_DESCRIPTOR],
		description: COMPARE_AND_RESET_ENCRYPTION_KEYS_DESCRIPTOR,
	},
];
