# RustEDA website

The public website is served by GitHub Pages. Read-only live telemetry comes from the Worker in `relay/`. The engineering documentation stays in the upstream RustEDA repository.

## Local development

Use Node 24 and run the following from this repository.

```sh
npm ci
npm run dev
npm run build
npm run test:browser
```

Playwright uses installed Google Chrome. Its report includes screenshots at 1440×900 and 390×844. Set `PLAYWRIGHT_QA_DIR` to select a different output directory. Set `PLAYWRIGHT_SITE_URL` to check an already running preview or the deployed website.

## Public data

`PUBLIC_RELAY_URL` is the public Worker origin, with `/state`, `/stream`, and `/artifacts/`. `PUBLIC_LIVE_FEED_URL` can provide static polling through `state.json` and `history.json` when the Worker URL is unset. A run displays as live while its publisher reports `mode: live` and a heartbeat under one minute old.

Import an archive from a reviewed public snapshot prepared by the publisher.

```sh
npm run import:archive -- /path/to/public-snapshot
npm run build
```

A snapshot contains a `rusteda.live.v1` state, candidate history and referenced files below `artifacts/`. An optional `events.jsonl` provides the terminal replay. The importer checks asset references and GDS hashes, forces archive mode and writes `SHA256SUMS.txt`. Only publish allowlisted files from the snapshot export. A measured unsigned baseline layout can use `archive_layout`. It appears as unqualified in the viewport. `d0_baseline` and `champion` are reserved for records with a complete gate receipt.

The separate hero and module layout images are crops of the RustEDA Ibex + SRAM documentation figure with SHA-256 `44aee77dd3a3b20399b36cac2cb802fd977d095bfb62b5dfbced8d8fcb778030`. See `public/receipts/ibex-layout-pair.json`. To regenerate the benchmark receipt index and copies from a pinned RustEDA checkout, run `node scripts/generate-evidence.mjs /path/to/RustEDA`.

## Pages

Select GitHub Actions as the Pages source. Set the `PUBLIC_RELAY_URL` repository variable to the public relay URL before running the workflow. A custom domain can use `public/CNAME` and the GitHub Pages custom-domain setting. The workflow reads the origin and mount path from GitHub Pages.

## Relay recovery

The Durable Object saves one SQLite row per committed batch. The production publisher spaces `/publish` requests by at least 1.25 seconds.

If the Durable Object write quota is exhausted, deploy with `--var RELAY_RECOVERY_UNTIL:<UTC deadline in Unix milliseconds>` to serve the same feed from the existing R2 bucket until shortly after the next quota reset. The relay seals the R2 checkpoint when the Durable Object accepts its next publication, keeping event IDs, duplicate detection, and the history pointer. Keep the same deployment variable on any redeploy until that handoff completes.
