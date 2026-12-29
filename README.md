# fluxmpp

the [fluxer](https://github.com/fluxerapp/fluxer) chat app as an [XMPP](https://xmpp.org) client. you sign in with your own XMPP account, and the fluxer interface shows your contacts, chats and group chats. there is no fluxer server: the app runs in your browser and connects directly to your XMPP server

try it at [fluxmpp.tijn.dev](https://fluxmpp.tijn.dev)

> [!NOTE]
> this is an unofficial fork, and the fluxer team does not maintain it. report problems with fluxmpp here, not to fluxer

## how it is different from fluxer

| | fluxer | fluxmpp |
| --- | --- | --- |
| account | a fluxer account | any XMPP account (prosody, ejabberd, conversations.im, ...) |
| server | a fluxer server | your XMPP server, over WebSocket. no fluxer backend runs |
| direct messages | fluxer DMs | XMPP chats with your roster contacts |
| communities | fluxer communities | XMPP group chats (MUC). each room is a community with one `chat` channel |
| end-to-end encryption | none | OMEMO, the same version that conversations, monal, dino and gajim use |
| history | fluxer servers | the message archive of your server (MAM) |
| other apps | fluxer apps only | talks to every XMPP client |

the fluxer interface does not change. an in-page fluxer instance ([LocalInstance.ts](fluxer_app/src/xmpp/LocalInstance.ts)) answers the REST API and the gateway that the app expects, and translates them to XMPP

## what works

- sign in with your JID (in the email field) and password. the WebSocket of your server is found automatically (XEP-0156)
- direct messages with your contacts, typing indicators and presence
- group chats: join a room with its address as the invite code, create rooms, and keep them in your bookmarks (XEP-0045, XEP-0402)
- OMEMO encryption in direct messages, and in private rooms (members only, real JIDs visible). encryption is on when the contact has an OMEMO device
- a small lock in the heading of encrypted messages, next to the time
- management of OMEMO keys, in the settings under Encryption and in the menu of each person: compare fingerprints, turn a key off, reset the keys with one person or with everyone, remove your old devices, or make a new key. new keys are trusted until you turn them off
- one identity key for all your browsers: an encrypted backup on your own server gives each new login the same fingerprint, so contacts do not have to trust a new key each time
- when the app of someone in a chat or a private room does not encrypt for your key, fluxmpp first sends their app your key, and if that is not enough, asks them in the chat to trust it. that request is not encrypted, so they can always read it. it does this at most once a week for each person
- shared history: each browser uploads the text it decrypted, encrypted, to your own server, so a new login can read messages that were sent before it existed
- status toast: a small toast at the top shows when you are offline or not connected, and what runs in the background (syncing missed messages, encryption keys, history backup). it floats over the page, so nothing moves. tap it to put it away: progress stays away until the work is done, and a new problem shows again
- clear notices when a message cannot be decrypted: what happened, whose side the problem is on, and what to do
- missed direct messages are fetched and decrypted when you open the tab again or reconnect. a room is only fetched when you open it, so it shows no unread mark for what was said while you were away
- history shows while it loads: messages come in one by one, from the oldest to the newest
- Read receipts (XEP-0333) in direct chats and rooms. Marking a chat read shares the message ID with the chat outside OMEMO encryption.
- names in rooms work as in gajim: type `@` and choose a person, and only their name goes in the message. a message with your nickname in it stands out, and shows a number on the room
- replies (XEP-0461): the message you answer shows above your answer. an app that does not know replies shows it as a quote instead. "quote" in the menu of a message gives you a plain-text quote that you can edit before you send it
- what you read stays read after a reload, and your other devices learn of it (XEP-0490), when your server and your other apps can do that
- Unicode reactions (XEP-0444). Reaction emoji travel outside OMEMO encryption.
- edit (XEP-0308) and delete (XEP-0424) your own messages, and see the edits and deletions of others, also the ones a room moderator makes (XEP-0425). a delete asks other apps to hide the message: an app without support still shows it, and the archive of the server may keep it. a file message can be deleted but not edited
- files: HTTP upload (XEP-0363), encrypted files (`aesgcm://`, XEP-0454), and inline images
- profile pictures (XEP-0084, XEP-0153)
- on iOS: haptic feedback on taps, and a layout that fits the keyboard

## what does not work yet

- deleting the messages of others as a room moderator
- voice and video calls
- fluxer-only features such as forwarding, threads, publishing and the notification inbox are turned off

## privacy

your XMPP password is kept in the local storage of your browser, so that a reload signs you in again. OMEMO keys and decrypted messages are kept in IndexedDB in your browser. the backup of your identity key and the shared history are stored in private nodes on your XMPP server. a key from your password encrypts them, so a person with your password and access to your server can read them. servers can limit how many items a node keeps, so the oldest shared history can be lost

## run it yourself

the app is static files and a small cloudflare worker that finds the WebSocket of a server. you need pnpm, and rust with the `wasm32-unknown-unknown` target

```sh
pnpm install --filter "fluxer_app..."
fluxer_app/fluxmpp/setup.sh
cd fluxer_app && FLUXER_APP_DEV_PORT=5173 ./node_modules/.bin/rspack serve --mode development
```

[fluxer_app/fluxmpp/README.md](fluxer_app/fluxmpp/README.md) explains how the parts fit together and how to test against a local prosody server

## upstream

fluxmpp is a fork of [fluxerapp/fluxer](https://github.com/fluxerapp/fluxer), and upstream changes are merged into `main`. the XMPP layer was ported from an earlier client, and most of it is in [fluxer_app/src/xmpp](fluxer_app/src/xmpp)

## license

the source is licensed under the [AGPL-3.0-or-later](./LICENSE) license, the same as fluxer. fluxer artwork is licensed under [CC BY-SA 4.0](./fluxer_static/LICENSE), and third-party material keeps its own terms, listed in [fluxer_static/THIRD_PARTY_LICENSES.md](./fluxer_static/THIRD_PARTY_LICENSES.md). the fluxer name and logo are covered by the [name and marks policy](https://fluxer.com/governance#name-and-marks) of fluxer. fluxmpp is not a fluxer product
