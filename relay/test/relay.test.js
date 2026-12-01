import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const port = process.env.RELAY_PORT || 18789;
const token = randomBytes(24).toString("hex");
const auth = { Authorization: `Bearer ${token}` };
const origin = "https://lab-emi.github.io";
const schema = "rusteda.live.v1";
const run = "relay-integration-fixture";
let relay;
const get = (suffix, opts) => relay.get(suffix, opts);
const sha256 = (body) => createHash("sha256").update(body).digest("hex");

async function localWorker(listenPort, ...variables) {
  const endpoint = `http://127.0.0.1:${listenPort}`;
  const get = (path, opts) => fetch(endpoint + path, opts);
  const temp = await mkdtemp(join(tmpdir(), "rusteda-relay-test-"));
  const worker = spawn(process.execPath, ["node_modules/wrangler/bin/wrangler.js",
    "dev", "--ip", "127.0.0.1", "--port", String(listenPort),
    "--persist-to", temp, "--var", `PUBLISHER_TOKEN:${token}`, ...variables], {
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"],
  });
  const close = async () => {
    if (worker.exitCode === null) {
      worker.kill("SIGTERM");
      await new Promise((resolve) => worker.once("exit", resolve));
    }
    await rm(temp, { recursive: true, force: true });
  };
  let output = "";
  for (const stream of [worker.stdout, worker.stderr]) {
    stream.on("data", (part) => { output += String(part).replaceAll(token, "[test-token]"); });
  }
  for (let attempt = 0; attempt < 200 && worker.exitCode === null; attempt++) {
    try {
      const response = await get("/health", { signal: AbortSignal.timeout(300) });
      if (response.ok) return { endpoint, get, close };
    } catch { /* The local runtime is still booting. */ }
    await delay(100);
  }
  await close();
  assert.fail(output);
}

before(async () => { relay = await localWorker(port); });
after(async () => { await relay?.close(); });

function publish(state, events, more = {}) {
  return get("/publish", { method: "POST", headers: auth, body: JSON.stringify({
    schema, batch_id: "relay-test-1", state, events, ...more,
  }) });
}

async function readEvent(reader, wanted) {
  const deadline = AbortSignal.timeout(3000);
  let pending = "";
  for (;;) {
    const next = await Promise.race([
      reader.read(),
      new Promise((_, reject) => deadline.addEventListener("abort", () => reject(deadline.reason), { once: true })),
    ]);
    assert.equal(next.done, false);
    pending += new TextDecoder().decode(next.value);
    const records = pending.split("\n\n");
    pending = records.pop();
    for (const record of records) {
      const data = record.split("\n").find((line) => line.startsWith("data: "));
      if (data) {
        const parsed = JSON.parse(data.slice(6));
        if (parsed.type === wanted) return parsed;
      }
    }
  }
}

test("loopback Worker authentication, immutable R2, SSE/WS and snapshot", async () => {
  assert.equal((await (await get("/state")).json()).mode, "standby");
  assert.equal((await get("/publish", { method: "POST", body: "{}" })).status, 401);
  assert.equal((await get("/publish", { method: "POST", headers: auth, body: "{}" })).status, 400);
  const preflight = { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "GET" } };
  assert.equal((await get("/state", preflight)).status, 204);
  for (const host of ["https://rusteda.com", "https://www.rusteda.com"]) {
    const response = await get("/state", { ...preflight, headers: { ...preflight.headers, Origin: host } });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), host);
    assert.equal(response.headers.get("Access-Control-Allow-Methods"), "GET, HEAD");
  }
  assert.equal((await get("/state", { headers: { Origin: "https://example.org" } })).headers.get("Access-Control-Allow-Origin"), null);
  assert.equal((await get("/state", { headers: { Origin: origin } })).headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal((await get("/artifacts/missing.json")).status, 404);

  const key = `runs/${run}/history/fixture.json`;
  const tileKey = `runs/${run}/candidates/D0/tiles/0/0/0.png`;
  const fixtureTile = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH5sAAAAASUVORK5CYII=", "base64");
  const put = (uploadKey, body, digest = sha256(body)) => get(`/publish/artifacts/${uploadKey}`, {
    method: "PUT", headers: { ...auth, "X-Content-SHA256": digest }, body,
  });
  assert.equal((await put(key, "[]")).status, 201);
  assert.equal((await put(key, "[]")).status, 200);
  assert.equal((await put(key, "[0]")).status, 409);
  const bad = await put(tileKey, fixtureTile, "a".repeat(64));
  assert.equal(bad.status, 400, await bad.text());
  assert.equal((await put(tileKey, fixtureTile)).status, 201);
  const tile = await get(`/artifacts/${tileKey}`);
  assert.equal(tile.headers.get("X-Content-SHA256"), sha256(fixtureTile));
  assert.equal(tile.headers.get("Content-Type"), "image/png");
  assert.deepEqual(Buffer.from(await tile.arrayBuffer()), fixtureTile);
  assert.equal((await get(`/artifacts/${tileKey}`, { headers: { "If-None-Match": tile.headers.get("ETag") } })).status, 304);
  assert.equal((await get(`/artifacts/${tileKey}`, { method: "HEAD" })).headers.get("Content-Length"), String(fixtureTile.length));

  const sse = await get("/stream");
  const reader = sse.body.getReader();
  const ws = new WebSocket(relay.endpoint.replace("http:", "ws:") + "/ws");
  try {
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    const wsEvent = new Promise((resolve) => ws.addEventListener("message", (m) => resolve(JSON.parse(m.data)), { once: true }));
    const ts = new Date().toISOString();
    const state = { schema, run_id: run, heartbeat_utc: ts, iteration: 0, mode: "standby", agent_seats: [], pipeline_stages: [] };
    const events = [{ schema, ts, type: "heartbeat" }];
    const result = await publish(state, events, { history_key: key });
    assert.equal(result.status, 200, await result.clone().text());
    const event = await readEvent(reader, "heartbeat");
    assert.equal(event.id, 1);
    assert.deepEqual(await wsEvent, event);
    assert.deepEqual(await (await get("/state")).json(), state);
    assert.deepEqual(await (await get("/artifacts/history.json")).json(), []);
    const alias = await get("/artifacts/candidates/D0/tiles/0/0/0.png");
    assert.equal(alias.headers.get("Cache-Control"), "no-cache");
    assert.deepEqual(Buffer.from(await alias.arrayBuffer()), fixtureTile);
    assert.equal((await (await publish(state, events, { history_key: key })).json()).duplicate, true);
    const resumed = await get("/stream", { headers: { "Last-Event-ID": "0" } });
    const replay = resumed.body.getReader();
    assert.equal((await readEvent(replay, "heartbeat")).id, 1);
    await replay.cancel();

    // A heartbeat while a later asset batch is staging leaves references available.
    const ahead = new Date(Date.parse(ts) + 2000).toISOString();
    const pulse = await publish({ ...state, heartbeat_utc: ahead, iteration: 2 }, events, {
      batch_id: "relay-test-pulse", pulse: true,
    });
    assert.equal(pulse.status, 200);
    const committed = await publish({ ...state, heartbeat_utc: new Date(Date.parse(ts) + 1000).toISOString() },
      events, { batch_id: "relay-test-later", history_key: key });
    assert.equal(committed.status, 200);
    assert.equal((await (await get("/state")).json()).heartbeat_utc, ahead);
    assert.equal((await (await get("/artifacts/history.json")).json()).length, 0);

    // A new run cannot inherit the prior run's replay or mutable state.
    const newRun = "relay-second-fixture";
    const later = new Date(Date.parse(ts) + 3000).toISOString();
    assert.equal((await publish({ ...state, run_id: newRun, heartbeat_utc: later }, events, {
      batch_id: "relay-test-new-run",
    })).status, 200);
    assert.equal((await publish(state, events, { batch_id: "relay-test-stale" })).status, 409);
    const nextStream = (await get("/stream", { headers: { "Last-Event-ID": "0" } })).body.getReader();
    const nextEvent = await readEvent(nextStream, "heartbeat");
    assert.equal(nextEvent.run_id, newRun);
    assert.equal(nextEvent.id, 4);
    await nextStream.cancel();
  } finally {
    ws.close();
    await reader.cancel();
  }
});

test("R2 recovery retains authenticated state, history, and SSE IDs through automatic handoff", { timeout: 25_000 }, async (t) => {
  const until = Date.now() + 8000;
  const recovery = await localWorker(Number(port) + 1, "--var", `RELAY_RECOVERY_UNTIL:${until}`);
  t.after(recovery.close);
  const request = recovery.get;
  const origin = "https://rusteda.com";
  const ts = new Date().toISOString();
  const state = { schema, run_id: "relay-recovery-fixture", heartbeat_utc: ts, iteration: 1,
    mode: "live", agent_seats: [], pipeline_stages: [] };
  const key = `runs/${state.run_id}/history/proof.json`;
  const history = JSON.stringify([{ candidate_id: "D0" }]);
  const batch = (id, current = state) => request("/publish", { method: "POST", headers: auth,
    body: JSON.stringify({ schema, batch_id: id, state: current,
      history_key: key, events: [{ schema, ts: current.heartbeat_utc, type: "heartbeat" }] }) });

  assert.equal((await request("/publish", { method: "POST", body: "{}" })).status, 401);
  assert.equal((await batch("recovery-first")).status, 409);
  const pulse = await request("/publish", { method: "POST", headers: auth,
    body: JSON.stringify({ schema, batch_id: "recovery-upload-pulse", state, pulse: true, events: [] }) });
  assert.equal(pulse.status, 200);
  assert.deepEqual(await (await request("/state")).json(), state);
  assert.deepEqual(await (await request("/artifacts/history.json")).json(), []);
  assert.equal((await request(`/publish/artifacts/${key}`, {
    method: "PUT", headers: { ...auth, "X-Content-SHA256": sha256(history) }, body: history,
  })).status, 201);
  assert.equal((await batch("recovery-first")).status, 200);
  assert.equal((await batch("recovery-first").then((response) => response.json())).duplicate, true);
  const result = await request("/state", { headers: { Origin: origin } });
  assert.equal(result.headers.get("Access-Control-Allow-Origin"), origin);
  assert.deepEqual(await result.json(), state);
  assert.equal(await (await request("/artifacts/history.json")).text(), history);
  assert.equal((await request(`/artifacts/_relay-recovery/v1/${until}.json`)).status, 404);

  const firstReader = (await request("/stream")).body.getReader();
  const first = await readEvent(firstReader, "heartbeat");
  await firstReader.cancel();
  assert.equal(first.run_id, state.run_id);
  assert.ok(first.id > 1e14, "fixture really published through the recovery backend");

  await delay(Math.max(0, until - Date.now() + 25));
  assert.equal((await batch("recovery-first").then((response) => response.json())).duplicate, true);
  const later = { ...state, iteration: 2, heartbeat_utc: new Date().toISOString() };
  assert.equal((await batch("after-handoff", later)).status, 200);
  assert.deepEqual(await (await request("/state")).json(), later);
  assert.equal(await (await request("/artifacts/history.json")).text(), history);
  const resumed = (await request("/stream", { headers: { "Last-Event-ID": String(first.id) } })).body.getReader();
  try {
    const last = await readEvent(resumed, "heartbeat");
    assert.equal(last.id, first.id + 1);
    assert.equal(last.ts, later.heartbeat_utc);
  } finally {
    await resumed.cancel();
  }
});

test("the public stream accepts bounded Pi activity and rejects raw result fields", async () => {
  const ts = new Date(Date.now() + 10_000).toISOString();
  const state = { schema, run_id: "relay-pi-fixture", heartbeat_utc: ts, iteration: 1,
    mode: "live", agent_seats: [], pipeline_stages: [] };
  const activity = { id: "2".repeat(32), tool: "bash", command: "git diff --stat",
    redacted: false, status: "running" };
  const start = { schema, ts, type: "terminal_line", channel: "thought", level: "info",
    text: "Bash tool started", tool_activity: activity };
  const end = { ...start, text: "Bash tool completed",
    tool_activity: { ...activity, status: "completed", output_lines: 3, output_bytes: 97, exit_code: 0 } };
  const options = { batch_id: "relay-pi-fixture" };
  for (const invalid of [
    { ...start, tool_activity: { ...activity, args: { command: "raw" } } },
    { ...start, tool_activity: { ...activity, command: "pwd\nraw" } },
    { ...start, tool_activity: { ...activity, output_bytes: 5 } },
    { ...start, type: "heartbeat" },
    { ...end, tool_activity: { ...end.tool_activity, output_lines: -1 } },
    { ...end, tool_activity: { ...end.tool_activity, output: "raw stdout" } },
    { ...end, result: { command: "raw command" } },
  ]) {
    assert.equal((await publish(state, [invalid], options)).status, 400);
  }
  assert.equal((await publish(state, [start], { batch_id: "relay-pi-fixture-start" })).status, 200);
  assert.equal((await publish(state, [end], options)).status, 200);

  const reader = (await get("/stream", { headers: { "Last-Event-ID": "0" } })).body.getReader();
  try {
    const first = await readEvent(reader, "terminal_line");
    assert.deepEqual(first.tool_activity, activity);
    const resumed = (await get("/stream", { headers: { "Last-Event-ID": String(first.id) } })).body.getReader();
    try {
      const last = await readEvent(resumed, "terminal_line");
      assert.deepEqual(last.tool_activity, end.tool_activity);
    } finally {
      await resumed.cancel();
    }
  } finally {
    await reader.cancel();
  }
});
