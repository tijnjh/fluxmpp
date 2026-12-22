// SPDX-License-Identifier: AGPL-3.0-or-later

import type {ComposerTypeaheadActiveState} from '@app/features/lexical/composer/ComposerTypeaheadModifierGuard';
import {isOffsetInsideCodeBlock} from '@app/features/lexical/composer/codeBlockIndent';
import {$getComposerScanText, $getComposerSelectionRange} from '@app/features/lexical/composer/composerOffsets';
import {$focusFirstInvalidSlashSlot} from '@app/features/lexical/composer/slashSlots';
import {isIOSMobileOrTabletUserAgent} from '@app/features/platform/notifications/NotificationAlertOptions';
import {isPrimaryModifierPressed} from '@app/features/platform/utils/PlatformHelpers';
import {mergeRegister} from '@lexical/utils';
import {
	COMMAND_PRIORITY_CRITICAL,
	COMMAND_PRIORITY_HIGH,
	KEY_DOWN_COMMAND,
	KEY_ENTER_COMMAND,
	type LexicalEditor,
} from 'lexical';

interface ComposerEnterOptions {
	typeaheadActiveState: ComposerTypeaheadActiveState;
	getSubmitOnEnter: () => boolean;
	getOnEnter: () => (() => void) | undefined;
}

function $isSelectionInCodeBlock(): boolean {
	const range = $getComposerSelectionRange();
	return range != null && isOffsetInsideCodeBlock($getComposerScanText(), range.start);
}

export function registerComposerEnter(
	editor: LexicalEditor,
	{typeaheadActiveState, getSubmitOnEnter, getOnEnter}: ComposerEnterOptions,
): () => void {
	// the iOS keyboard also sets shiftKey on enter when the next letter gets an automatic capital, for
	// example after "hello. ". only when you press shift yourself does it send that key too
	const isIOS = isIOSMobileOrTabletUserAgent(navigator.userAgent, navigator.maxTouchPoints);
	let shiftPressed = false;
	const trackShift = editor.registerCommand(
		KEY_DOWN_COMMAND,
		(event: KeyboardEvent) => {
			shiftPressed = event.key === 'Shift' || (shiftPressed && event.shiftKey && event.key === 'Enter');
			return false;
		},
		COMMAND_PRIORITY_CRITICAL,
	);
	const submit = editor.registerCommand(
		KEY_ENTER_COMMAND,
		(event: KeyboardEvent | null) => {
			if (typeaheadActiveState.current || event == null) {
				return false;
			}
			const onEnter = getOnEnter();
			if (getSubmitOnEnter() && onEnter != null) {
				if (!event.shiftKey || (isIOS && !shiftPressed)) {
					if (!isPrimaryModifierPressed(event) && $isSelectionInCodeBlock()) {
						return false;
					}
					event.preventDefault();
					if ($focusFirstInvalidSlashSlot()) {
						return true;
					}
					onEnter();
					return true;
				}
				return false;
			}
			if (isPrimaryModifierPressed(event) && onEnter != null) {
				event.preventDefault();
				if ($focusFirstInvalidSlashSlot()) {
					return true;
				}
				onEnter();
				return true;
			}
			return false;
		},
		COMMAND_PRIORITY_HIGH,
	);
	return mergeRegister(trackShift, submit);
}
