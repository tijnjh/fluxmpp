// SPDX-License-Identifier: AGPL-3.0-or-later

// xmppcord: the in page instance answers the network calls of fluxer, so it loads first
import '@app/xmpp/LocalInstance';
import '@app/app/BootShell.css';
import '@fluxer/fonts/css/fluxer-sans.css';
import '@fluxer/fonts/css/fluxer-mono.css';
import '@fluxer/fonts/css/variables.css';
import '@fluxer/fonts/css/locale-fallbacks.css';
import '@app/app/font-fallback.css';
import '@app/app/fonts/fallback/fallback-faces.css';
import '@app/app/globals.css';
import '@app/features/ui/focus_ring/FocusRingReset.css';
import '@app/features/theme/styles/generated/color-system.css';
import '@app/features/theme/styles/generated/message-layout.css';
import '@app/features/theme/styles/preflight.css';

import {preloadLocalMedia} from '@app/xmpp/LocalMedia';

// xmppcord: the saved profile pictures first, but never more than a moment
void Promise.race([preloadLocalMedia().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1500))]).finally(
	() => import(/* webpackMode: "eager" */ '@app/indexMain'),
);
