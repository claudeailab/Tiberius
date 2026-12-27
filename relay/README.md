# The relay

Apple takes notifications for an iPhone app only from its publisher. Everyone runs their own Tiberius, so each one gives its
sealed messages to this small service, which hands them to Apple with the publisher's key. It can't read them.

- `worker.js`: the service, a [Cloudflare Worker](https://developers.cloudflare.com/workers/) with two Durable Objects (`Phone` counts, `Signer` signs)
- `pack.mjs`: the same without comments, for uploading
- `tests/relay.test.ts`: its test

`POST /send` with `{ token, sealed, sandbox }` answers 200, 410 (the app is gone), 429 (too many) or 502 (Apple).

It needs these bindings: `PHONES` and `SIGNER` (Durable Objects, migration `new_sqlite_classes: ["Phone", "Signer"]`), `PACE`
(rate limit, 60 in 60 seconds), `TOPIC` (the app's bundle id) and the secrets `KEY` (the .p8 file of an APNs key), `KEY_ID` and
`TEAM_ID`. Invocation logs are off, so that nobody's address is kept.
