import { applyBatch, emptyCheckpoint } from "./checkpoint.js";

const recoverySchema = "rusteda.relay-recovery.v1";
const casAttempts = 8;
const pollIntervalMs = 1000;
const maxPolls = 25;
const connectionMs = 25000;
const encoder = new TextEncoder();

export function recoveryKey(until) {
  if (!Number.isSafeInteger(until) || until <= 0) throw new RangeError("Invalid relay recovery deadline");
  // The public artifact routes accept only keys rooted under runs/.
  return `_relay-recovery/v1/${until}.json`;
}

export async function readRecovery(bucket, key, etag) {
  const entry = etag
    ? await bucket.get(key, { onlyIf: { etagDoesNotMatch: etag } })
    : await bucket.get(key);
  // A conditional R2 GET with an unchanged ETag returns metadata without a body.
  if (!entry || typeof entry.json !== "function") return null;
  const value = await entry.json();
  const checkpoint = value?.checkpoint;
  if (value?.schema !== recoverySchema || typeof value.sealed !== "boolean"
      || !checkpoint || !Array.isArray(checkpoint.ring) || !Array.isArray(checkpoint.seen)
      || !Number.isSafeInteger(checkpoint.sequence) || checkpoint.sequence < 0
      || typeof entry.etag !== "string" || !entry.etag) {
    throw new Error("Invalid relay recovery checkpoint");
  }
  return { checkpoint, etag: entry.etag, sealed: value.sealed };
}

function storeRecovery(bucket, key, checkpoint, sealed, etag) {
  return bucket.put(key, JSON.stringify({ schema: recoverySchema, checkpoint, sealed }), {
    onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: "application/json", cacheControl: "no-store" },
  });
}

export async function publishRecovery(bucket, key, batch) {
  for (let attempt = 0; attempt < casAttempts; attempt++) {
    const saved = await readRecovery(bucket, key);
    if (saved?.sealed) return { unavailable: true };
    const prior = saved?.checkpoint ?? emptyCheckpoint(Date.now() * 1000);
    // The publisher builds upload pulses from its last acknowledged snapshot.
    if (!saved && batch.pulse) prior.state = batch.state;
    const result = applyBatch(prior, batch);
    if (result.duplicate || result.reason) return result;
    if (await storeRecovery(bucket, key, result.checkpoint, false, saved?.etag)) return result;
  }
  return { unavailable: true };
}

export async function sealRecovery(bucket, key) {
  for (let attempt = 0; attempt < casAttempts; attempt++) {
    const saved = await readRecovery(bucket, key);
    const checkpoint = saved?.checkpoint ?? emptyCheckpoint();
    // Even an unused recovery window needs a sealed marker. A publisher that
    // started before the deadline may otherwise create the key after handoff.
    if (saved?.sealed || await storeRecovery(bucket, key, checkpoint, true, saved?.etag)) {
      return checkpoint.state === null ? null : checkpoint;
    }
  }
  // An absent checkpoint can be skipped. An unstable checkpoint cannot.
  throw new Error("Relay recovery checkpoint is busy");
}

function lastEventId(request) {
  const raw = request.headers.get("Last-Event-ID") ?? "";
  const number = /^\d{1,16}$/.test(raw) ? Number(raw) : 0;
  return Number.isSafeInteger(number) ? number : 0;
}

function delay(signal, ms) {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

async function poll(bucket, key, after, signal, emit, keepalive = () => true) {
  const start = Date.now();
  let nextKeepalive = start + 15000;
  let etag;
  for (let count = 0; count < maxPolls && !signal.aborted; count++) {
    if (Date.now() - start >= connectionMs) return;
    const saved = await readRecovery(bucket, key, etag);
    if (signal.aborted) return;
    if (saved) {
      etag = saved.etag;
      for (const event of saved.checkpoint.ring) {
        if (event.id <= after) continue;
        if (!emit(event)) return;
        after = event.id;
      }
      if (saved.sealed) return;
    }
    const now = Date.now();
    if (now >= nextKeepalive) {
      if (!keepalive()) return;
      nextKeepalive = now + 15000;
    }
    if (count + 1 === maxPolls) return;
    const remaining = start + connectionMs - now;
    if (remaining <= 0) return;
    await delay(signal, Math.min(remaining, pollIntervalMs));
  }
}

function openSse(bucket, key, request) {
  const stop = new AbortController();
  const disconnect = request.signal;
  let controller;
  const finish = () => {
    if (stop.signal.aborted) return;
    stop.abort();
    disconnect?.removeEventListener("abort", finish);
    try { controller?.close(); } catch { /* Already canceled. */ }
  };
  const emit = (chunk) => {
    if (stop.signal.aborted || controller.desiredSize <= 0) return false;
    controller.enqueue(encoder.encode(chunk));
    return true;
  };
  const stream = new ReadableStream({
    start(target) {
      controller = target;
      if (disconnect?.aborted) {
        finish();
        return;
      }
      disconnect?.addEventListener("abort", finish, { once: true });
      emit("retry: 2000\n: connected\n\n");
      void poll(bucket, key, lastEventId(request), stop.signal, (event) => (
        emit(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      ), () => emit(": keepalive\n\n")).then(finish, finish);
    },
    cancel: finish,
  }, { highWaterMark: 160 });
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "X-Content-Type-Options": "nosniff",
  } });
}

function openWebSocket(bucket, key, request) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return Response.json({ error: "Unknown route" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const [client, server] = Object.values(new WebSocketPair());
  const stop = new AbortController();
  const finish = (code, reason) => {
    if (stop.signal.aborted) return;
    stop.abort();
    try { server.close(code, reason); } catch { /* Already disconnected. */ }
  };
  server.accept();
  server.addEventListener("close", () => stop.abort(), { once: true });
  server.addEventListener("error", () => finish(1011, "Stream error"), { once: true });
  server.addEventListener("message", () => finish(1008, "Read-only stream"), { once: true });
  void poll(bucket, key, lastEventId(request), stop.signal, (event) => {
    if (stop.signal.aborted || server.readyState !== 1 || server.bufferedAmount > 512 * 1024) return false;
    server.send(JSON.stringify(event));
    return true;
  }).then(() => finish(1000, "Reconnect"), () => finish(1011, "Stream error"));
  return new Response(null, { status: 101, webSocket: client });
}

export function openRecoveryStream(bucket, key, request, { websocket = false } = {}) {
  return websocket ? openWebSocket(bucket, key, request) : openSse(bucket, key, request);
}
