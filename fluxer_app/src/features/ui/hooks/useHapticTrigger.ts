// SPDX-License-Identifier: AGPL-3.0-or-later

import {hapticTrigger} from 'ios-haptics';
import {type RefCallback, useCallback, useEffect, useRef} from 'react';

function removeHapticTrigger(element: HTMLElement) {
	element.querySelector(':scope > [data-haptic-trigger]')?.remove();
}

// ios-haptics puts a transparent label over the element. a tap on it toggles a hidden switch, and ios safari plays a haptic.
// it does nothing on other platforms. use hapticRef as a ref for an element that is always enabled
export function hapticRef(element: HTMLElement | null) {
	hapticTrigger(element);
}

// when the element is disabled, remove the label so that a tap does not play a haptic.
// the ref callback is stable, so it is safe to use with useMergeRefs
export function useHapticTrigger<T extends HTMLElement>(enabled = true): RefCallback<T> {
	const elementRef = useRef<T | null>(null);
	const enabledRef = useRef(enabled);
	enabledRef.current = enabled;

	useEffect(() => {
		const element = elementRef.current;
		if (!element) return;
		if (enabled) {
			hapticTrigger(element);
		} else {
			removeHapticTrigger(element);
		}
	}, [enabled]);

	return useCallback((element: T | null) => {
		elementRef.current = element;
		if (element && enabledRef.current) {
			hapticTrigger(element);
		}
	}, []);
}
