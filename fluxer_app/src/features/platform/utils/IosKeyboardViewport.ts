// SPDX-License-Identifier: AGPL-3.0-or-later

import {Platform} from '@app/features/platform/types/Platform';

// ios safari does not resize the page when the keyboard opens. it pans the page up until the
// focused input is visible, and shows the empty space below the app (where the toolbar was).
// keep the app as high as the visible area, and keep the page at the top
export function installIosKeyboardViewport() {
	const viewport = window.visualViewport;
	if (!Platform.isIOSWeb || !viewport) return;
	const root = document.documentElement;
	let frame = 0;
	const update = () => {
		frame = 0;
		root.style.setProperty('--visual-viewport-height', `${viewport.height}px`);
		if (window.scrollY !== 0 || viewport.offsetTop !== 0) window.scrollTo(0, 0);
	};
	const schedule = () => {
		if (!frame) frame = requestAnimationFrame(update);
	};
	viewport.addEventListener('resize', schedule);
	viewport.addEventListener('scroll', schedule);
	update();
}
