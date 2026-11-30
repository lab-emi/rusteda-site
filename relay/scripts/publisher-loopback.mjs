// Run with a real layout artifact produced by the local RustLayout pipeline.
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const cli = promisify(execFile);
const root = process.env.DEMO_RUSTEDA_ROOT || "/mnt/data2/cgao/demo-rusteda";
if (!process.argv[2]) throw new Error("Supply the layout artifact directory");
const layout = resolve(process.argv[2]);
const port = Number(process.env.RELAY_PORT || 18790);
const origin = `http://127.0.0.1:${port}`;
const runId = "publisher-loopback-test";
const tmp = await mkdtemp(join(root, "qa", "publisher-"));
const run = join(tmp, runId);
const token = randomBytes(32).toString("hex");
const envFile = join(tmp, "test.env");
const secrets = join(tmp, "publisher.env");
const harness = join(root, "harness");
await writeFile(envFile, `PUBLISHER_TOKEN=${token}\n`, { mode: 0o600 });
await writeFile(secrets, `PUBLISHER_TOKEN=${token}\nRELAY_URL=${origin}\n`, { mode: 0o600 });
const worker = spawn(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "dev",
  "--port", String(port), "--ip", "127.0.0.1", "--env-file", envFile, "--persist-to", join(tmp, "r2")], {
  cwd: fileURLToPath(new URL("..", import.meta.url)),
  env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: "ignore",
});
try {
  for (let attempt = 0; ; attempt++) {
    try {
      if ((await fetch(`${origin}/health`, { signal: AbortSignal.timeout(500) })).ok) break;
    } catch { /* Runtime is booting. */ }
    assert.ok(attempt < 150, "Wrangler did not start");
    await delay(100);
  }
  const setup = [
    "import sys",
    "from pathlib import Path",
    "from runtime_data import Ledger, copy_public_artifacts",
    "run, source = [Path(arg) for arg in sys.argv[1:]]",
    'ledger = Ledger(run, "Loopback test", 128000, None)',
    'url = copy_public_artifacts(run, "GDS-control", source)',
    'ledger.state["archive_layout"] = {"candidate_id": "GDS-control", "layout_manifest_url": url}',
    "ledger.checkpoint()",
    'ledger.event("heartbeat", mode="standby")',
  ].join("\n");
  await cli("/usr/bin/python3", ["-c", setup, run, layout], { env: { ...process.env, PYTHONPATH: harness } });
  const stream = await fetch(`${origin}/stream`);
  const sse = stream.body.getReader();
  const start = performance.now();
  try {
    await cli("/usr/bin/python3", [join(harness, "telemetry_publisher.py"), "--run", run,
      "--secrets", secrets, "--once"], { timeout: 240000 });
    let display = "";
    while (!display.includes("event: heartbeat")) {
      const chunk = await Promise.race([sse.read(), delay(4500).then(() => { throw new Error("SSE stalled"); })]);
      assert.ok(!chunk.done, "SSE closed before the heartbeat");
      display += new TextDecoder().decode(chunk.value);
    }
    const state = await (await fetch(`${origin}/state`)).json();
    assert.equal(state.run_id, runId);
    assert.equal(state.mode, "standby");
    const manifestURL = new URL(state.archive_layout.layout_manifest_url, origin);
    const manifest = await (await fetch(manifestURL)).json();
    const preview = await fetch(new URL(manifest.preview_4k_webp, manifestURL));
    const download = await fetch(new URL(manifest.download_gds_url, manifestURL));
    const hashes = {
      manifest: (await fetch(manifestURL, { method: "HEAD" })).headers.get("X-Content-SHA256"),
      preview: preview.headers.get("X-Content-SHA256"),
      gds: download.headers.get("X-Content-SHA256"),
    };
    assert.match(hashes.manifest, /^[a-f0-9]{64}$/);
    assert.match(hashes.preview, /^[a-f0-9]{64}$/);
    assert.match(hashes.gds, /^[a-f0-9]{64}$/);
    if (manifest.gds_sha256) assert.equal(hashes.gds, manifest.gds_sha256);
    assert.ok((await preview.arrayBuffer()).byteLength > 0);
    assert.ok((await download.arrayBuffer()).byteLength > 0);
    console.log(JSON.stringify({ state: state.mode, durableObject: true, sse: true, r2: hashes,
      firstUploadAndReadMs: Math.round(performance.now() - start) }));
  } finally {
    await sse.cancel();
  }
} finally {
  if (worker.exitCode === null) {
    worker.kill("SIGTERM");
    await new Promise((r) => worker.once("exit", r));
  }
  await rm(tmp, { recursive: true, force: true });
}
