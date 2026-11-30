# RustEDA live relay

GitHub Pages reads the snapshot at `/state`, the event feed at `/stream`
or `/ws`, and the current history at `/artifacts/history.json`. A SQLite
Durable Object stores the current snapshot and a 128-event reconnect
buffer. R2 stores history versions and layout artifacts under immutable
`/artifacts/runs/…` addresses.

Local integration uses a disposable token and loopback bindings.

```sh
npm ci
npm test
npx wrangler deploy --dry-run
```

The production publisher sends an authenticated `PUT` for each artifact with
`X-Content-SHA256`. Uploading the same key and digest is idempotent. A
subsequent `POST /publish` sends a versioned batch of public events, snapshot,
and the uploaded history key. The publisher persists its cursor and retries
the same batch after a disconnect.

Before deployment, authorize Wrangler in the account selected for RustEDA
and enable R2 in that account. Provision the bucket `rusteda-live-artifacts`
and deploy using the checked-in configuration. Store `PUBLISHER_TOKEN` as a
Worker secret and in a mode-600 host credential file outside the site
repository. The issuer must keep the public bucket access disabled because
the Worker serves the verified read path. Set `PUBLIC_RELAY_URL` on the site
repository to the deployed HTTPS origin.
