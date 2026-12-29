# fluxmpp

Fluxer's app with its server swapped for XMPP. The Fluxer UI runs unchanged; everything it would
ask a Fluxer server is answered inside the page.

## How it fits

- `src/xmpp/LocalInstance.ts` is the Fluxer instance the app talks to, running in the page. It
  answers discovery and the REST API (through `fetch`, and through `performTransport` in
  `src/features/platform/transport/RestTransport.ts`), and runs the gateway as a fake `WebSocket`.
- `src/xmpp/Accounts.ts` signs in to XMPP and keeps each account under the token Fluxer holds, so a
  reload signs in again.
- `src/xmpp/XmppSession.ts` is one XMPP account as Fluxer data and events: the roster becomes users
  and friends, each contact a direct message channel, chat messages `MESSAGE_CREATE`, chat states
  `TYPING_START`, presence `PRESENCE_UPDATE`, and history comes from the archive (XEP-0313).
- `src/xmpp/Revisions.ts` is edits and deletions: an edit (XEP-0308) or a deletion (XEP-0424, XEP-0425) is a
  message of its own, kept by the id it names until the message it changes is here, and only taken from
  the one who sent that message, or from the room when a moderator deletes it.
- `src/xmpp/Replies.ts` is replies (XEP-0461). a reply repeats the answered message as a quote in its
  body, marked as a fallback (XEP-0428), for apps that do not know replies. the quote is left out when
  the answered message can be shown, and stays when it is not here, so it always shows once.
- `src/xmpp/ReadPositions.ts` is how far each chat was read, kept in the browser and shared with other
  devices through a private PEP node (XEP-0490).
- `src/xmpp/Rooms.ts` is group chats (XEP-0045) as communities: each joined room is a community with
  one `chat` channel, its occupants are the members (answering the member list of gateway op 14),
  and the rooms to join come from the bookmarks of the account (XEP-0402). Creating a community makes
  a room on the group chat service of your server, joining one takes the address of a room as the
  invite code, and leaving removes the bookmark. A contact's invite joins the room right away.
- `src/xmpp/Avatars.ts` is profile pictures: PEP avatars (XEP-0084), else vCard photos (XEP-0153),
  cached by hash. Fluxer knows a picture by its hash, so `getMediaURL` in
  `src/features/user/utils/AvatarUtils.ts` asks `src/xmpp/LocalMedia.ts` for a blob URL first, and
  `index.tsx` loads the saved pictures before the app starts, since Fluxer first draws from its own
  cache. Changing your avatar in the settings publishes a PEP avatar. A room's picture is its
  community icon.
- `src/xmpp/Media.ts` is files: a message that is only a file link becomes an attachment, an
  `aesgcm://` link (XEP-0454) is downloaded and decrypted into a blob URL, and files you attach go up
  through HTTP upload (XEP-0363), encrypted whenever the chat is. `src/features/messaging/utils/
  MediaProxyUtils.ts` leaves URLs that are not on the Fluxer media server alone.
- `src/xmpp/Ids.ts` gives JIDs, rooms and messages the snowflakes Fluxer expects.
- `src/xmpp/Names.ts` replaces the pings of fluxer (`<@id>`), whose ids only one browser knows. a name
  goes out as plain text, and a room message with our nickname or JID in it gets us as its `mentions`,
  so fluxer shows it as a ping. the rules for a match are close to those of gajim
- `src/xmpp/Omemo.ts` is OMEMO (XEP-0384, the `eu.siacs.conversations.axolotl` version Conversations
  uses), ported from the earlier client with its keys in a per-account IndexedDB store (`src/xmpp/Kv.ts`).
  Chats are encrypted whenever the contact has an OMEMO device, and rooms when they are private
  (members only, real JIDs visible), for every member. Decrypted and sent text is cached
  in the same store, since the archive's copies can't be decrypted twice.
- `src/xmpp/OmemoKeys.ts` is what the interface can do with the OMEMO keys: list them, turn one off,
  reset the sessions of one person or of everyone, remove own devices, and make a new key. every key
  is trusted until the user turns it off. if all keys of a person are off, a message to them fails,
  and it never goes out as plain text. `src/features/encryption` has the settings page, the dialog of
  a person, and the lock on messages. `src/xmpp/MessageEncryption.ts` knows which messages were
  encrypted
- `src/xmpp/TrustRequests.ts` is for people whose app does not encrypt for this browser. their app first
  gets our key in an OMEMO message without text, in case it does not know this browser yet. if their next
  messages still leave us out, one message in the chat asks them to trust our fingerprint. it is not
  encrypted, as they may not be able to read us either. it goes out when you read the chat, as writing
  marks it as read, and at most once a week for each person. strangers are not asked
- `src/xmpp/IdentityBackup.ts` keeps the OMEMO identity key in a private PEP node, encrypted with a
  key from the XMPP password, so each new browser gets its own device id but the same fingerprint.
  Browsers that did not start for 30 days leave the device list. `src/xmpp/EncryptionNotice.ts`
  is the text shown when a message or file cannot be decrypted.
- `src/xmpp/XmppActivity.ts` holds the connection state and the background work of the session.
  `XmppStatusToast` shows it in a toast at the top, which hides only when all is well or when the user taps it.
- `fluxmpp/discover-middleware.mjs` finds the WebSocket of a server (XEP-0156) in the dev server,
  since most servers publish it without CORS headers.

## Run it

Needs pnpm and Rust with the `wasm32-unknown-unknown` target, no C toolchain.

```sh
pnpm install --filter "fluxer_app..."   # from the repo root
fluxer_app/fluxmpp/setup.sh
cd fluxer_app && FLUXER_APP_DEV_PORT=5173 ./node_modules/.bin/rspack serve --mode development
```

Sign in with a JID in the email field. Direct messages and rooms work, with OMEMO, profile pictures,
files, reactions and replies.

The tests need only Node, and the Cloudflare build (`fluxmpp/build.sh`) runs them before it builds:

```sh
cd fluxer_app && node --test 'src/**/*.test.mjs'
```

## Debug against a local server

`fluxmpp/dev/prosody.sh` starts a throwaway Prosody on localhost (it needs `apt install prosody`,
and runs as you, not as the system service) with `alice@localhost` and `bob@localhost`, password
`password`, as contacts of each other, a group chat service at `conference.localhost` and file
upload at `upload.localhost`.
Discovery maps `localhost` to it, so sign in to the fork as
one of them. Running the earlier client as the other one (its WebSocket field set to
`ws://localhost:5280/xmpp-websocket`) gives a second OMEMO client to talk to.

## Cut so far

- UI that needs the Fluxer server is commented out, with an `fluxmpp:` comment that says why: favorites,
  pins, search, forward, friend requests, notes, status, saved media,
  stickers, GIFs, group chats, calls and the settings that go with them. Long upstream lists use a
  small set of names instead: `SETTINGS_WITHOUT_EFFECT` and `ACTIONS_WITHOUT_EFFECT`.
- Settings and mutes are kept per account in this browser (`src/xmpp/Settings.ts`), not on a server.
- `inline_scripts/preboot-gateway.js` is no longer included: it opens the Fluxer gateway before the
  in-page instance exists.
- `libfluxcore` and `libfluxwebp` are stand-ins (`fluxmpp/wasm-stubs`): zstd for the Fluxer
  gateway, image cropping and WebP encoding.
