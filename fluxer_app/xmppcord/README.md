# xmppcord

Fluxer's app with its server swapped for XMPP. The Fluxer UI runs unchanged; everything it would
ask a Fluxer server is answered inside the page.

## How it fits

- `src/xmpp/LocalInstance.ts` is the Fluxer instance the app talks to, running in the page. It
  answers discovery and the REST API (through `fetch`, and through `performTransport` in
  `src/features/platform/transport/RestTransport.ts`), and runs the gateway as a fake `WebSocket`.
- `src/xmpp/StubBackend.ts` is made-up data in Fluxer's wire shapes. This is the part XMPP
  replaces: the roster becomes users, chats become channels, stanzas become messages.

## Run it

Needs pnpm and Rust with the `wasm32-unknown-unknown` target, no C toolchain.

```sh
pnpm install --filter "fluxer_app..."   # from the repo root
fluxer_app/xmppcord/setup.sh
cd fluxer_app && FLUXER_APP_DEV_PORT=5173 ./node_modules/.bin/rspack serve --mode development
```

Any email and password sign in for now.

## Cut so far

- `inline_scripts/preboot-gateway.js` is no longer included: it opens the Fluxer gateway before the
  in-page instance exists.
- `libfluxcore` and `libfluxwebp` are stand-ins (`xmppcord/wasm-stubs`): zstd for the Fluxer
  gateway, image cropping and WebP encoding.
