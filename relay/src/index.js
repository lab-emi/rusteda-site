import { DurableObject } from "cloudflare:workers";
import { applyBatch, fromLegacy, maxReplay } from "./checkpoint.js";
import { openRecoveryStream, publishRecovery, readRecovery, recoveryKey, sealRecovery } from "./recovery.js";

const schema = "rusteda.live.v1";
const maxStateBytes = 15 * 1024;
const maxBatchBytes = 64 * 1024;
const maxArtifactBytes = 95 * 1024 * 1024;
const textEncoder = new TextEncoder();
const checkpointKey = "checkpoint-v2";
const legacyKeys = ["state", "seen-batches", "ring", "sequence", "committed-heartbeat", "history-key"];
const standby = { schema, mode: "standby", run_id: null, heartbeat_utc: null,
  iteration: 0, agent_seats: [], pipeline_stages: [] };
const eventTypes = new Set([
  "seat_update", "stage_pulse", "terminal_line",
  "candidate_result", "champion_promoted", "heartbeat",
]);
const stages = new Set(["isa_sim", "rustsys", "rustroad", "rustrcx", "ruststa", "signoff", "blind", "rustlayout"]);
const seatStates = new Set(["thinking", "editing", "screening", "idle", "handoff"]);
const statuses = new Set(["qualified", "failed_screen", "failed_physical", "failed_blind", "abandoned"]);
const piToolNames = { bash: "Bash", read: "Read", edit: "Edit", write: "Write" };
const piToolStatuses = { running: "started", completed: "completed", failed: "failed" };
const piToolFields = new Set(["id", "tool", "command", "redacted", "status", "output_lines", "output_bytes", "exit_code"]);
const piTerminalFields = new Set(["schema", "type", "ts", "channel", "level", "text", "tool_activity"]);
const mimeTypes = {
  json: "application/json", txt: "text/plain", webp: "image/webp",
  png: "image/png", gds: "application/octet-stream", rlay: "application/octet-stream",
};
const artifactPattern = /^runs\/[A-Za-z0-9_-]{1,80}\/(?:[A-Za-z0-9_-]{1,80}\/)*[A-Za-z0-9_-]{1,120}\.(json|txt|webp|png|gds|rlay)$/;
const digestPattern = /^[a-f0-9]{64}$/;

const response = (body, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});
const error = (message, status) => response({ error: message }, status);
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const boundedText = (v, max) => typeof v === "string" && v.length <= max;
const utc = (v) => boundedText(v, 40) && Number.isFinite(Date.parse(v));
const nonnegative = (v) => Number.isSafeInteger(v) && v >= 0;
const artifactKey = (url) => url.split("/").slice(2).join("/");

function validSeat(value) {
  return object(value) && boundedText(value.id, 60) && seatStates.has(value.state);
}

function validStage(value) {
  return object(value) && stages.has(value.id) && ["idle", "running", "pass", "fail"].includes(value.status);
}

function configuredRecovery(env) {
  const until = Number(env.RELAY_RECOVERY_UNTIL);
  if (Number.isSafeInteger(until) && until > 0) return { until, key: recoveryKey(until) };
  return null;
}

function publication(result) {
  if (result.unavailable) return error("Recovery publication is temporarily unavailable", 503);
  if (result.reason) return error(result.reason, 409);
  return response({ ok: true, duplicate: result.duplicate ?? false, sent: result.events?.length ?? 0 });
}

function validToolLine(event) {
  const tool = event.tool_activity;
  if (!object(tool) || !Object.keys(event).every((key) => piTerminalFields.has(key))
      || !Object.keys(tool).every((key) => piToolFields.has(key))
      || typeof tool.tool !== "string" || typeof tool.status !== "string"
      || !Object.hasOwn(piToolNames, tool.tool) || !Object.hasOwn(piToolStatuses, tool.status)
      || typeof tool.id !== "string" || !/^[a-f0-9]{32}$/.test(tool.id)
      || !boundedText(tool.command, 180) || !/^[\x20-\x7e·]+$/u.test(tool.command)
      || typeof tool.redacted !== "boolean"
      || event.text !== `${piToolNames[tool.tool]} tool ${piToolStatuses[tool.status]}`) return false;

  const hasOutput = ["output_lines", "output_bytes", "exit_code"].some((key) => key in tool);
  return (!hasOutput || tool.status !== "running")
    && (tool.output_lines === undefined || nonnegative(tool.output_lines))
    && (tool.output_bytes === undefined || nonnegative(tool.output_bytes))
    && (tool.exit_code === undefined || (tool.tool === "bash" && nonnegative(tool.exit_code) && tool.exit_code <= 255));
}

function validEvent(event) {
  if (!object(event) || event.schema !== schema || !eventTypes.has(event.type) || !utc(event.ts)) return false;
  if ("tool_activity" in event && event.type !== "terminal_line") return false;
  switch (event.type) {
    case "seat_update":
      return validSeat(event.seat);
    case "stage_pulse":
      return validStage(event.stage);
    case "terminal_line":
      return ["thought", "diff", "eda", "gate"].includes(event.channel)
        && ["info", "warn", "error"].includes(event.level) && boundedText(event.text, 1200)
        && (!("tool_activity" in event) || validToolLine(event));
    case "candidate_result":
    case "champion_promoted":
      return object(event.candidate) && boundedText(event.candidate.candidate_id, 80)
        && statuses.has(event.candidate.status)
        && (event.type !== "champion_promoted" || event.candidate.status === "qualified");
    default:
      return true;
  }
}

function validBatch(value) {
  if (!object(value) || value.schema !== schema
      || !boundedText(value.batch_id, 96) || !/^[\w-]+$/.test(value.batch_id)
      || !Array.isArray(value.events) || value.events.length > 100
      || !object(value.state) || (value.pulse !== undefined && value.pulse !== true)
      || (value.pulse && value.history_key !== undefined)) return false;
  const state = value.state;
  if (state.schema !== schema || !["live", "standby"].includes(state.mode)
      || !boundedText(state.run_id, 80) || !/^[\w-]+$/.test(state.run_id)
      || !utc(state.heartbeat_utc) || !nonnegative(state.iteration)
      || !Array.isArray(state.agent_seats) || state.agent_seats.length > 8
      || !Array.isArray(state.pipeline_stages) || state.pipeline_stages.length > 8
      || !state.agent_seats.every(validSeat) || !state.pipeline_stages.every(validStage)
      || textEncoder.encode(JSON.stringify(state)).length >= maxStateBytes) return false;
  if (value.history_key !== undefined && (
    !boundedText(value.history_key, 400) || !artifactPattern.test(value.history_key)
    || !value.history_key.startsWith(`runs/${state.run_id}/`)
    || !value.history_key.endsWith(".json")
  )) return false;
  return value.events.every(validEvent);
}

async function readBatch(request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const parts = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBatchBytes) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(joined));
  } catch {
    return null;
  }
}

async function canPublish(request, token) {
  const bearer = request.headers.get("Authorization");
  if (!token || !bearer?.startsWith("Bearer ") || bearer.length > 512) return false;
  const [provided, expected] = await Promise.all(
    [bearer.slice(7), token].map((value) => crypto.subtle.digest("SHA-256", textEncoder.encode(value))),
  );
  return crypto.subtle.timingSafeEqual(provided, expected);
}

async function writeArtifact(request, bucket, key, extension) {
  const digest = request.headers.get("X-Content-SHA256") || "";
  const declaredSize = request.headers.get("Content-Length");
  const size = Number(declaredSize);
  if (!digestPattern.test(digest) || !declaredSize || !Number.isSafeInteger(size)
      || size < 1 || !request.body) return error("SHA-256 and content length required", 400);
  if (size > maxArtifactBytes) return error("Artifact exceeds size limit", 413);
  const existing = await bucket.head(key);
  if (existing) {
    return existing.customMetadata?.sha256 === digest && existing.size === size
      ? response({ sha256: digest, existing: true }) : error("Immutable key already exists", 409);
  }
  let created;
  try {
    created = await bucket.put(key, request.body, {
      onlyIf: { etagDoesNotMatch: "*" },
      sha256: digest,
      customMetadata: { sha256: digest },
      httpMetadata: {
        contentType: mimeTypes[extension],
        ...(extension === "gds" || extension === "rlay"
          ? { contentDisposition: `attachment; filename="${key.split("/").at(-1)}"` } : {}),
      },
    });
  } catch (err) {
    if (String(err).toLowerCase().match(/checksum|sha256|digest/)) {
      return error("Artifact checksum mismatch", 400);
    }
    throw err;
  }
  if (!created) {
    const concurrent = await bucket.head(key);
    return concurrent?.customMetadata?.sha256 === digest && concurrent.size === size
      ? response({ sha256: digest, existing: true }) : error("Immutable key already exists", 409);
  }
  return response({ sha256: digest, key }, 201);
}

async function readArtifact(request, bucket, key, mutable = false) {
  const onlyIf = request.headers;
  const artifact = request.method === "HEAD"
    ? await bucket.head(key)
    : await bucket.get(key, { onlyIf });
  if (!artifact) return error("Artifact is unavailable", 404);
  const headers = new Headers();
  artifact.writeHttpMetadata(headers);
  headers.set("ETag", artifact.httpEtag);
  headers.set("X-Content-SHA256", artifact.customMetadata?.sha256 || "");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cache-Control", mutable ? "no-cache" : "public, max-age=31536000, immutable");
  if (request.headers.get("If-None-Match")?.split(/,\s*/).includes(artifact.httpEtag)) {
    return new Response(null, { status: 304, headers });
  }
  if (request.method !== "HEAD" && !("body" in artifact)) {
    return new Response(null, { status: 412, headers });
  }
  headers.set("Content-Length", String(artifact.size));
  return new Response(request.method === "HEAD" ? null : artifact.body, { headers });
}

async function readImmutable(request, env, ctx, key) {
  if (request.method !== "GET" || request.headers.has("If-None-Match") || request.headers.has("If-Match")) {
    return await readArtifact(request, env.ARTIFACTS, key);
  }
  const url = new URL(request.url);
  url.search = "";
  const cacheKey = new Request(url);
  const stored = await caches.default.match(cacheKey);
  if (stored) return stored;
  const fresh = await readArtifact(request, env.ARTIFACTS, key);
  if (fresh.status === 200) ctx.waitUntil(caches.default.put(cacheKey, fresh.clone()));
  return fresh;
}

async function readForge(env, request, recovery) {
  if (!recovery) return await env.FORGE.getByName("forge-v1").fetch(request);
  const path = new URL(typeof request === "string" ? request : request.url).pathname;
  if (path === "/stream" || path === "/ws") {
    if (path === "/stream" && request.method !== "GET") return error("Unknown route", 404);
    if (path === "/ws" && request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return error("Unknown route", 404);
    }
    return await openRecoveryStream(env.ARTIFACTS, recovery.key, request, { websocket: path === "/ws" });
  }
  const checkpoint = (await readRecovery(env.ARTIFACTS, recovery.key))?.checkpoint;
  return path === "/state" ? response(checkpoint?.state ?? standby) : response({ key: checkpoint?.historyKey ?? null });
}

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    const method = request.method;
    const origin = request.headers.get("Origin");
    const origins = (env.ALLOWED_ORIGINS || "").split(",").map((entry) => entry.trim());
    const read = method === "GET" || method === "HEAD";
    const allowedOrigin = origin && origins.includes(origin);
    const configured = configuredRecovery(env);
    const recovery = configured && Date.now() < configured.until ? configured : null;
    let result;
    if (method === "OPTIONS") {
      result = allowedOrigin && /^GET$|^HEAD$/.test(request.headers.get("Access-Control-Request-Method") || "")
        ? new Response(null, { status: 204, headers: {
          "Access-Control-Allow-Methods": "GET, HEAD",
          "Access-Control-Allow-Headers": "Last-Event-ID, If-None-Match",
          "Access-Control-Max-Age": "86400",
        } }) : error("Origin or method is not allowed", 403);
    } else if (read && path === "/health") {
      result = response({ ok: true, schema });
    } else if (read && (path === "/state" || path === "/stream" || path === "/ws")) {
      if (path === "/ws" && origin && !allowedOrigin) return error("Origin is not allowed", 403);
      result = await readForge(env, request, recovery);
    } else if (read && path === "/artifacts/history.json") {
      const pointer = await readForge(env, "https://forge.internal/_history-key", recovery);
      const { key } = await pointer.json();
      result = key ? await readArtifact(request, env.ARTIFACTS, key, true) : response([]);
    } else if (read && path.startsWith("/artifacts/")) {
      let key = artifactKey(path);
      const alias = key.startsWith("candidates/");
      if (alias) {
        const state = await readForge(env, "https://forge.internal/state", recovery);
        const { run_id: runId } = await state.json();
        key = runId ? `runs/${runId}/${key}` : "";
      }
      if (!artifactPattern.test(key)) result = error("Artifact is unavailable", 404);
      else result = alias ? await readArtifact(request, env.ARTIFACTS, key, true)
        : await readImmutable(request, env, ctx, key);
    } else if ((method === "POST" && path === "/publish")
        || (method === "PUT" && path.startsWith("/publish/artifacts/"))) {
      if (!await canPublish(request, env.PUBLISHER_TOKEN)) return error("Unauthorized", 401);
      if (method === "PUT") {
        const key = path.slice("/publish/artifacts/".length);
        const match = key.length <= 400 && artifactPattern.exec(key);
        return match ? await writeArtifact(request, env.ARTIFACTS, key, match[1]) : error("Invalid artifact key", 400);
      }
      const batch = await readBatch(request);
      if (!validBatch(batch)) return error("Invalid rusteda.live.v1 batch", 400);
      if (batch.history_key && !await env.ARTIFACTS.head(batch.history_key)) {
        return error("History must be uploaded before publishing its reference", 409);
      }
      if (recovery) return publication(await publishRecovery(env.ARTIFACTS, recovery.key, batch));
      return await env.FORGE.getByName("forge-v1").fetch("https://forge.internal/_publish", {
        method: "POST", body: JSON.stringify(batch),
      });
    } else {
      result = error("Unknown route", 404);
    }
    if (result.status === 101) return result;
    const headers = new Headers(result.headers);
    headers.set("Vary", "Origin");
    if (allowedOrigin) {
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Access-Control-Expose-Headers", "ETag, X-Content-SHA256");
    }
    return new Response(method === "HEAD" ? null : result.body, {
      status: result.status, headers,
    });
  },
};

function sse(event) {
  return textEncoder.encode(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
}

export class LiveForge extends DurableObject {
  streams = new Set();

  async loadCheckpoint(seal = false) {
    const storage = this.ctx.storage;
    const saved = await storage.get(checkpointKey);
    const recovery = configuredRecovery(this.env);
    if (recovery && saved?.recoveryUntil !== recovery.until) {
      const checkpoint = seal ? await sealRecovery(this.env.ARTIFACTS, recovery.key)
        : (await readRecovery(this.env.ARTIFACTS, recovery.key))?.checkpoint;
      if (checkpoint?.state) return checkpoint;
    }
    return saved ?? fromLegacy(await storage.get(legacyKeys));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/state") {
      return response((await this.loadCheckpoint()).state ?? standby);
    }
    if (url.pathname === "/_history-key") {
      return response({ key: (await this.loadCheckpoint()).historyKey });
    }
    if (url.pathname === "/stream" && request.method === "GET") return await this.openStream(request);
    if (url.pathname === "/ws" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname !== "/_publish" || request.method !== "POST") return error("Unknown route", 404);
    const batch = await request.json();
    const result = await this.ctx.blockConcurrencyWhile(async () => {
      const next = applyBatch(await this.loadCheckpoint(true), batch);
      if (next.checkpoint) {
        // One SQLite KV row per publication. Commit before notifying subscribers.
        const recoveryUntil = configuredRecovery(this.env)?.until ?? null;
        await this.ctx.storage.put(checkpointKey, { ...next.checkpoint, recoveryUntil });
        this.broadcast(next.events);
      }
      return next;
    });
    return publication(result);
  }

  async openStream(request) {
    // Register under the same input gate as publication to avoid replay gaps.
    return await this.ctx.blockConcurrencyWhile(async () => {
      if (this.streams.size >= 256) return error("Stream capacity reached", 503);
      const last = Number(request.headers.get("Last-Event-ID") || 0);
      const replay = (await this.loadCheckpoint()).ring.filter(({ id }) => id > last);
      let subscription;
      const close = () => {
        if (!subscription) return;
        clearInterval(subscription.timer);
        this.streams.delete(subscription);
      };
      const stream = new ReadableStream({
        start: (controller) => {
          subscription = { controller, close, timer: setInterval(() => {
            try {
              if (controller.desiredSize <= 0) {
                controller.close();
                close();
                return;
              }
              controller.enqueue(textEncoder.encode(": keepalive\n\n"));
            } catch {
              close();
            }
          }, 15000) };
          this.streams.add(subscription);
          controller.enqueue(textEncoder.encode("retry: 2000\n: connected\n\n"));
          for (const event of replay) controller.enqueue(sse(event));
        },
        cancel: close,
      }, { highWaterMark: maxReplay + 32 });
      return new Response(stream, { headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Content-Type-Options": "nosniff",
      } });
    });
  }

  broadcast(events) {
    const sockets = this.ctx.getWebSockets();
    for (const event of events) {
      const data = sse(event);
      for (const sub of this.streams) {
        try {
          if (sub.controller.desiredSize <= 0) {
            sub.controller.close();
            sub.close();
          } else {
            sub.controller.enqueue(data);
          }
        } catch {
          sub.close();
        }
      }
      for (const socket of sockets) {
        try {
          socket.send(JSON.stringify(event));
        } catch {
          socket.close(1011, "Stream write failed");
        }
      }
    }
  }

  webSocketMessage(socket) {
    socket.close(1008, "Read-only stream");
  }

  webSocketError(socket) {
    socket.close(1011, "Stream error");
  }
}
