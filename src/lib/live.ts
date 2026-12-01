import { useEffect, useState } from 'react';
import archiveIndex from './archive-index.json';
import { asset } from './site';

export const schema = 'rusteda.live.v1';
export const stageNames = {
  isa_sim: 'ISA Sim', rustsys: 'RustSys', rustroad: 'RustROAD', rustrcx: 'RustRCX',
  ruststa: 'RustSTA', signoff: 'Signoff', blind: 'Blind', rustlayout: 'RustLayout',
};
export type StageId = keyof typeof stageNames;
export interface Stage {
  id: StageId;
  status: 'idle' | 'running' | 'pass' | 'fail';
  candidate_id?: string;
  elapsed_s?: number;
  detail?: string;
}
export interface Seat {
  id: string;
  role: string;
  state: 'thinking' | 'editing' | 'screening' | 'idle' | 'handoff';
  current_hypothesis?: string;
  active_parent_id?: string;
  tokens_per_sec?: number;
}
export interface Metrics {
  fom?: number;
  ipc?: number;
  ips_mips?: number;
  fmax_ss_mhz?: number;
  die_area_um2?: number;
  stdcell_area_um2?: number;
  cell_count?: number;
  transistor_count?: number;
  power_mw?: number;
  epi_pj?: number;
  layout_manifest_url?: string;
}
export interface Candidate extends Metrics {
  candidate_id: string;
  parent_id?: string;
  iter?: number;
  status?: 'qualified' | 'failed_screen' | 'failed_physical' | 'failed_blind' | 'abandoned';
  timestamp_utc?: string;
  strict_pareto?: boolean;
  summary?: string;
  mutation_summary?: string;
  fail_gate?: string;
  is_champion_at_time?: boolean;
  gds_sha256?: string;
}
export interface Snapshot {
  schema: typeof schema;
  mode: 'live' | 'standby';
  run_id?: string;
  started_utc?: string;
  heartbeat_utc?: string;
  model_display_name?: string;
  iteration?: number;
  context_tokens?: number;
  handoff_limit_tokens?: number;
  handoff_count?: number;
  agent_seats?: Seat[];
  pipeline_stages?: Stage[];
  d0_baseline?: Metrics | null;
  champion?: Candidate | null;
  archive_layout?: Candidate | null;
  round_seconds?: number;
  last_iteration_elapsed_s?: number;
}
export interface Layer {
  name: string;
  color: string;
  shape_count?: number;
  url?: string;
  image_url?: string;
  transparent_url?: string;
}
export interface SramMacro {
  id: string;
  label: string;
  master: string;
  capacity_kib: number;
  bbox_um: [number, number, number, number];
}
export interface Manifest {
  candidate_id?: string;
  die_bbox_um: [number, number, number, number];
  viewport_bbox_um?: [number, number, number, number];
  die_area_um2?: number;
  stdcell_area_um2?: number;
  transistor_count?: { nmos?: number; pmos?: number; total?: number } | number;
  layers?: Layer[];
  sram_macros?: SramMacro[];
  preview_4k_webp?: string;
  tile_pyramid?: {
    tile_size: number; max_zoom: number; url_template: string;
    width?: number; height?: number;
  };
  xor_vs_d0_webp?: string;
  xor_stats?: { a_only_px: number; b_only_px: number; iou: number };
  critical_path_overlay?: number[][] | { points: number[][] };
  download_gds_url?: string;
  download_rlay_url?: string;
  gds_sha256?: string;
}
export interface ToolActivity {
  id: string;
  tool: 'bash' | 'read' | 'edit' | 'write';
  command: string;
  redacted: boolean;
  status: 'running' | 'completed' | 'failed';
  output_lines?: number;
  output_bytes?: number;
  exit_code?: number;
}
export interface Line {
  ts?: string;
  channel: 'thought' | 'diff' | 'eda' | 'gate';
  level?: string;
  text: string;
  tool_activity?: ToolActivity;
}
type Status = 'LIVE' | 'ARCHIVE REPLAY' | 'STANDBY';
export interface Feed {
  snapshot?: Snapshot;
  history: Candidate[];
  lines: Line[];
  source: string;
  status: Status;
  archiveEvents?: RecordEvent[];
}
export type RecordEvent = {
  schema: typeof schema;
  type: string;
  data?: unknown;
  candidate?: Candidate;
  stage?: Stage;
  seat?: Seat;
} & Partial<Snapshot & Seat & Line & Omit<Stage, 'status'> & Omit<Candidate, 'status'>> & { status?: Stage['status'] | Candidate['status'] };

const archiveSource = asset('archive/');
const initial: Feed = { history: [], lines: [], source: archiveSource, status: archiveIndex.available ? 'ARCHIVE REPLAY' : 'STANDBY' };
const relay = (import.meta.env.PUBLIC_RELAY_URL ?? '').replace(/\/$/, '');
const liveFeed = (import.meta.env.PUBLIC_LIVE_FEED_URL ?? '').replace(/\/$/, '');

export const joinUrl = (root: string, path: string) => {
  if (/^https?:\/\//i.test(path)) return path;
  if (/^\/\//.test(path)) return '';
  const url = new URL(path.replace(/^\//, ''), new URL(`${root.replace(/\/$/, '')}/`, window.location.href));
  return /^https?:$/.test(url.protocol) ? url.href : '';
};

async function fetchJSON<T>(url: string, signal: AbortSignal, cache: RequestCache = 'no-store'): Promise<T> {
  const response = await fetch(url, { signal, cache });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
function fresh(snapshot?: Snapshot) {
  const stamp = snapshot?.heartbeat_utc ? Date.parse(snapshot.heartbeat_utc) : 0;
  const age = Date.now() - stamp;
  return snapshot?.mode === 'live' && age >= -10_000 && age < 60_000;
}
function candidateList(current: Candidate[], candidate?: Candidate) {
  if (!candidate?.candidate_id) return current;
  const previous = current.find((item) => item.candidate_id === candidate.candidate_id);
  return [...current.filter((item) => item.candidate_id !== candidate.candidate_id), { ...previous, ...candidate }]
    .sort((a, b) => (a.iter ?? 0) - (b.iter ?? 0));
}
function publicToolActivity(value: unknown): ToolActivity | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { id, tool, command, redacted, status, output_lines, output_bytes, exit_code } = value as Partial<ToolActivity>;
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) return;
  if (tool !== 'bash' && tool !== 'read' && tool !== 'edit' && tool !== 'write') return;
  if (status !== 'running' && status !== 'completed' && status !== 'failed') return;
  if (typeof command !== 'string' || !command.trim() || Array.from(command).length > 180
    || /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(command) || typeof redacted !== 'boolean') return;
  if ([output_lines, output_bytes].some((count) => count !== undefined && (!Number.isSafeInteger(count) || count < 0))
    || (exit_code !== undefined && !Number.isSafeInteger(exit_code))) return;
  return { id, tool, command, redacted, status, output_lines, output_bytes, exit_code };
}

function lineFrom(entry: Partial<Line>): Line | undefined {
  const { ts, channel, level, text } = entry;
  if (typeof text !== 'string' || !text || (channel !== 'thought' && channel !== 'diff' && channel !== 'eda' && channel !== 'gate')) return;
  return {
    ts: typeof ts === 'string' ? ts : undefined,
    channel,
    level: typeof level === 'string' ? level : undefined,
    text,
    tool_activity: publicToolActivity(entry.tool_activity),
  };
}
function addLine(lines: Line[], entry: Line | undefined) {
  if (!entry) return lines;
  const activity = entry.tool_activity;
  if (activity) {
    const index = lines.findIndex((line) => line.tool_activity?.id === activity.id);
    if (index >= 0) {
      const previous = lines[index];
      const prior = previous.tool_activity!;
      if (prior.tool !== activity.tool || (prior.status !== 'running' && activity.status === 'running')) return lines;
      return lines.map((line, at) => at === index ? { ...entry, ts: previous.ts ?? entry.ts, channel: previous.channel } : line);
    }
  } else if (lines.some((line) => !line.tool_activity && line.ts === entry.ts && line.channel === entry.channel && line.text === entry.text)) {
    return lines;
  }
  return [...lines.slice(-199), entry];
}
function updated<T extends { id: string }>(items: T[] | undefined, entry: T) {
  return [...(items ?? []).filter((item) => item.id !== entry.id), entry];
}

export function applyEvent(current: Feed, message: RecordEvent, type = message.type): Feed {
  if (!current.snapshot || (message.run_id && message.run_id !== current.snapshot.run_id)) return current;
  const entry = (message.data ?? message) as RecordEvent;
  const next = { ...current, snapshot: { ...current.snapshot } };
  switch (type) {
    case 'heartbeat': {
      const heartbeat = entry.heartbeat_utc ?? entry.ts;
      if (heartbeat && next.snapshot.heartbeat_utc && Date.parse(heartbeat) < Date.parse(next.snapshot.heartbeat_utc)) return current;
      if (heartbeat) next.snapshot.heartbeat_utc = heartbeat;
      if (entry.mode) next.snapshot.mode = entry.mode;
      if (entry.iteration !== undefined) next.snapshot.iteration = entry.iteration;
      if (entry.context_tokens !== undefined) next.snapshot.context_tokens = entry.context_tokens;
      if (entry.handoff_count !== undefined) next.snapshot.handoff_count = entry.handoff_count;
      break;
    }
    case 'seat_update': {
      const seat = entry.seat ?? entry as unknown as Seat;
      if (seat.id && seat.state) next.snapshot.agent_seats = updated(next.snapshot.agent_seats, seat);
      if (entry.context_tokens !== undefined) next.snapshot.context_tokens = entry.context_tokens;
      if (entry.handoff_count !== undefined) next.snapshot.handoff_count = entry.handoff_count;
      break;
    }
    case 'stage_pulse': {
      const stage = entry.stage ?? entry as unknown as Stage;
      if (stageNames[stage.id] && stage.status) next.snapshot.pipeline_stages = updated(next.snapshot.pipeline_stages, stage);
      break;
    }
    case 'terminal_line':
      next.lines = addLine(next.lines, lineFrom(entry));
      break;
    case 'candidate_result':
      next.history = candidateList(next.history, entry.candidate ?? entry as unknown as Candidate);
      break;
    case 'champion_promoted': {
      const champion = entry.candidate ?? entry.champion ?? entry as unknown as Candidate;
      if (champion.candidate_id) {
        if ((champion.fom ?? 0) >= (next.snapshot.champion?.fom ?? 0)) next.snapshot.champion = champion;
        next.history = candidateList(next.history, champion);
      }
    }
  }
  return next;
}

export function useFeed() {
  const [feed, setFeed] = useState<Feed>(initial);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let saved = initial;
    let lastRemote = initial;
    let isRemote = false;
    let busy = false;
    let subscription: EventSource | undefined;
    const eventTypes = ['heartbeat', 'seat_update', 'stage_pulse', 'terminal_line', 'candidate_result', 'champion_promoted'];
    const base = relay || liveFeed;

    async function loadArchive() {
      if (!archiveIndex.available) return;
      try {
        const [snapshot, history, eventText] = await Promise.all([
          fetchJSON<Snapshot>(asset('archive/state.json'), signal),
          fetchJSON<Candidate[]>(asset('archive/history.json'), signal),
          archiveIndex.events ? fetch(asset('archive/events.jsonl'), { signal }).then((response) => response.ok ? response.text() : '') : '',
        ]);
        if (snapshot.schema !== schema || !Array.isArray(history) || signal.aborted) return;
        const archiveEvents = eventText.split('\n').filter(Boolean).slice(-600).flatMap<RecordEvent>((raw) => {
          try {
            const entry = JSON.parse(raw) as RecordEvent;
            return entry.schema === schema && eventTypes.includes(entry.type) ? [entry] : [];
          } catch { return []; }
        });
        const lines = archiveEvents.reduce<Line[]>((result, entry) =>
          entry.type === 'terminal_line' ? addLine(result, lineFrom((entry.data ?? entry) as Line)) : result, []);
        saved = { snapshot, history, lines, archiveEvents, source: archiveSource, status: 'ARCHIVE REPLAY' };
        if (!isRemote) setFeed(saved);
      } catch { /* use the existing local state */ }
    }

    function setRemote(next: Feed) {
      lastRemote = next;
      isRemote = !!next.snapshot;
      setFeed(isRemote ? next : saved);
    }

    function receive(event: Event) {
      try {
        const message = JSON.parse((event as MessageEvent<string>).data) as RecordEvent;
        if (message.schema && message.schema !== schema) return;
        if (!lastRemote.snapshot || (message.run_id && message.run_id !== lastRemote.snapshot.run_id)) {
          void poll();
          return;
        }
        const next = applyEvent(lastRemote, message, event.type);
        next.status = fresh(next.snapshot) ? 'LIVE' : 'ARCHIVE REPLAY';
        setRemote(next);
      } catch { /* ignore unsupported messages */ }
    }

    async function poll() {
      if (!base || busy || signal.aborted) return;
      busy = true;
      try {
        const [snapshot, history] = await Promise.all([
          fetchJSON<Snapshot>(joinUrl(base, relay ? 'state' : 'state.json'), signal),
          fetchJSON<Candidate[]>(joinUrl(base, relay ? 'artifacts/history.json' : 'history.json'), signal).catch(() => undefined),
        ]);
        if (snapshot.schema !== schema || signal.aborted) return;
        const sameRun = lastRemote.snapshot?.run_id === snapshot.run_id;
        const rows = Array.isArray(history) ? history : sameRun ? lastRemote.history : [];
        const status: Status = fresh(snapshot) ? 'LIVE' : 'ARCHIVE REPLAY';
        if (snapshot.d0_baseline || snapshot.champion || snapshot.archive_layout || rows.length || status === 'LIVE') {
          setRemote({ snapshot, history: rows, source: base, lines: sameRun ? lastRemote.lines : [], status });
        }
        if (relay && !subscription) {
          subscription = new EventSource(joinUrl(relay, 'stream'));
          eventTypes.forEach((name) => subscription?.addEventListener(name, receive));
        }
      } catch {
        if (lastRemote.snapshot && !fresh(lastRemote.snapshot)) setRemote({ ...lastRemote, status: 'ARCHIVE REPLAY' });
      } finally { busy = false; }
    }

    void loadArchive();
    void poll();
    const pollTimer = window.setInterval(poll, relay ? 5_000 : 10_000);
    const heartbeatTimer = window.setInterval(() => {
      if (lastRemote.status === 'LIVE' && !fresh(lastRemote.snapshot)) setRemote({ ...lastRemote, status: 'ARCHIVE REPLAY' });
    }, 1_000);
    return () => {
      controller.abort();
      subscription?.close();
      window.clearInterval(pollTimer);
      window.clearInterval(heartbeatTimer);
    };
  }, []);
  return feed;
}

export const format = (value?: number, digits = 2) =>
  Number.isFinite(value) ? new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value as number) : '—';
