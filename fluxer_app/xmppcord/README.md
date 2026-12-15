# xmppcord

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
- `src/xmpp/Ids.ts` gives JIDs and messages the snowflakes Fluxer expects.
- `xmppcord/discover-middleware.mjs` finds the WebSocket of a server (XEP-0156) in the dev server,
  since most servers publish it without CORS headers.

## Run it

Needs pnpm and Rust with the `wasm32-unknown-unknown` target, no C toolchain.

```sh
pnpm install --filter "fluxer_app..."   # from the repo root
fluxer_app/xmppcord/setup.sh
cd fluxer_app && FLUXER_APP_DEV_PORT=5173 ./node_modules/.bin/rspack serve --mode development
```

Sign in with a JID in the email field. Direct messages work, without OMEMO so far: encrypted chats
show the fallback text. Rooms, reactions, replies and uploads are not wired up yet.

## Cut so far

- `inline_scripts/preboot-gateway.js` is no longer included: it opens the Fluxer gateway before the
  in-page instance exists.
- `libfluxcore` and `libfluxwebp` are stand-ins (`xmppcord/wasm-stubs`): zstd for the Fluxer
  gateway, image cropping and WebP encoding.
