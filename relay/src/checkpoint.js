export const maxReplay = 128;
const maxReplayBytes = 96 * 1024;
const encoder = new TextEncoder();
const volatileState = ["heartbeat_utc", "mode", "iteration", "context_tokens", "handoff_count",
  "agent_seats", "pipeline_stages"];

export function emptyCheckpoint(sequence = 0) {
  return { state: null, seen: [], ring: [], sequence, committedHeartbeat: null, historyKey: null };
}

export function fromLegacy(keys) {
  return {
    state: keys.get("state") || null,
    seen: keys.get("seen-batches") || [],
    ring: keys.get("ring") || [],
    sequence: keys.get("sequence") || 0,
    committedHeartbeat: keys.get("committed-heartbeat") || null,
    historyKey: keys.get("history-key") || null,
  };
}

function project(saved, latest) {
  const updated = Object.fromEntries(volatileState.filter((key) => key in latest).map((key) => [key, latest[key]]));
  return { ...saved, ...updated };
}

export function applyBatch(previous, batch) {
  const { state: prior, seen, ring: priorRing, committedHeartbeat } = previous;
  if (seen.includes(batch.batch_id)) return { duplicate: true };
  const sameRun = prior?.run_id === batch.state.run_id;
  const nextHeartbeat = Date.parse(batch.state.heartbeat_utc);
  const priorHeartbeat = Date.parse(prior?.heartbeat_utc);
  const priorStart = Date.parse(prior?.started_utc);
  const nextStart = Date.parse(batch.state.started_utc);
  if (batch.pulse ? (!sameRun || nextHeartbeat < priorHeartbeat)
    : prior && (!sameRun && (nextHeartbeat < priorHeartbeat || nextStart < priorStart)
      || sameRun && nextHeartbeat < Date.parse(committedHeartbeat))) {
    return { reason: "Stale snapshot" };
  }

  const state = batch.pulse ? project(prior, batch.state)
    : sameRun && nextHeartbeat < priorHeartbeat ? project(batch.state, prior) : batch.state;
  let sequence = previous.sequence;
  const events = batch.events.map((event) => ({ ...event, run_id: state.run_id, id: ++sequence }));
  const ring = [...(sameRun ? priorRing : []), ...events].slice(-maxReplay);
  while (encoder.encode(JSON.stringify(ring)).length > maxReplayBytes) ring.shift();
  const checkpoint = {
    state, ring, sequence,
    seen: [...seen, batch.batch_id].slice(-512),
    committedHeartbeat: batch.pulse ? committedHeartbeat : batch.state.heartbeat_utc,
    historyKey: batch.history_key ?? (sameRun ? previous.historyKey : null),
  };
  return { checkpoint, events };
}
