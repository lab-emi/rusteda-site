import { Activity, ChartNoAxesCombined, Cpu, GitBranch, Layers3, Pause, Play, Radio, TerminalSquare } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import LayoutView from './LayoutView';
import { asset } from '../lib/site';
import { applyEvent, format, stageNames, useFeed, type Candidate, type Feed, type Line, type Metrics, type Stage } from '../lib/live';

function PaneHeader({ icon, title, children }: { icon: React.ReactNode; title: string; children?: React.ReactNode }) {
  return <header className="pane-header"><h3>{icon}{title}</h3>{children}</header>;
}

function Traces({ stages, connected }: { stages: Stage[]; connected: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const context = surface.getContext('2d');
    if (!context) return;
    const board = surface.parentElement;
    if (!board) return;
    let frame = 0;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const active = connected && stages.some((s) => s.status !== 'idle') && !reduced.matches;
    const stageIDs = Object.keys(stageNames);
    let points: { x: number; y: number }[] = [];

    function paint(time: number) {
      if (!surface || !context) return;
      context.clearRect(0, 0, surface.width, surface.height);
      points.slice(1).forEach((to, index) => {
        const from = points[index];
        const status = stages.find((s) => s.id === stageIDs[index + 1])?.status;
        context.beginPath();
        context.moveTo(from.x, from.y);
        const half = (from.x + to.x) / 2;
        context.lineTo(half, from.y);
        context.lineTo(half, to.y);
        context.lineTo(to.x, to.y);
        context.strokeStyle = status === 'fail' ? '#974f44' : '#365269';
        context.lineWidth = 2;
        context.stroke();
        if (active && (status === 'running' || status === 'fail' || status === 'pass')) {
          const phase = ((time + index * 113) % 680) / 680;
          const position = status === 'fail' ? 1 - phase : phase;
          const total = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
          let distance = position * total;
          const dx = Math.abs(half - from.x);
          const dy = Math.abs(to.y - from.y);
          let x = half;
          let y = from.y;
          if (distance <= dx) x = from.x + Math.sign(half - from.x) * distance;
          else {
            distance -= dx;
            y = from.y + Math.sign(to.y - from.y) * Math.min(distance, dy);
            x = half + Math.sign(to.x - half) * Math.max(0, distance - dy);
          }
          context.beginPath();
          context.fillStyle = status === 'fail' ? '#ff7d70' : status === 'pass' ? '#4adbc0' : '#f08a4b';
          context.shadowBlur = 14;
          context.shadowColor = context.fillStyle;
          context.arc(x, y, 4, 0, Math.PI * 2);
          context.fill();
          context.shadowBlur = 0;
        }
      });
      if (active) frame = requestAnimationFrame(paint);
    }

    function resize() {
      if (!surface || !board) return;
      const bounds = board.getBoundingClientRect();
      const dpr = Math.min(devicePixelRatio || 1, 2);
      surface.width = Math.round(bounds.width * dpr);
      surface.height = Math.round(bounds.height * dpr);
      points = [...board.querySelectorAll('.stage')].map((node) => {
        const rect = node.getBoundingClientRect();
        return { x: (rect.left + rect.width / 2 - bounds.left) * dpr, y: (rect.top + rect.height / 2 - bounds.top) * dpr };
      });
      cancelAnimationFrame(frame);
      paint(0);
    }
    const observer = new ResizeObserver(resize);
    observer.observe(board);
    resize();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [connected, stages]);
  return <canvas className="stage-traces" aria-hidden="true" ref={canvas} />;
}

function Lineage({ items, selected, choose, baseline }: { items: Candidate[]; selected?: string; choose: (value: string) => void; baseline: boolean }) {
  const list = baseline ? [{ candidate_id: 'D0', status: 'qualified' }, ...items.filter((item) => item.candidate_id !== 'D0')] as Candidate[] : items;
  const [zoom, setZoom] = useState(false);
  const shown = (zoom ? list : list.slice(-7));
  const indexes = new Map(shown.map((item, index) => [item.candidate_id, index]));
  const column = 78;
  const positions = shown.map((item, index) => ({
    x: 30 + index * column, y: item.status && item.status !== 'qualified' ? 44 : 18,
  }));
  return <div className="lineage">
    <div className="minor-heading"><span><GitBranch size={15} /> Candidate lineage</span>{list.length > 7 && <button className="text-button" onClick={() => setZoom(!zoom)}>{zoom ? 'Recent' : 'All candidates'}</button>}</div>
    {list.length > 0 ? <div className="lineage-scroll"><div className="lineage-graph" style={{ width: Math.max(95, shown.length * column) }}>
      <svg width="100%" height="64" aria-hidden="true">
        {shown.map((item, index) => {
          const parent = indexes.get(item.parent_id ?? '');
          if (parent === undefined) return null;
          const a = positions[parent];
          const b = positions[index];
          return <path key={item.candidate_id} d={`M ${a.x} ${a.y} C ${(a.x + b.x) / 2} ${a.y}, ${(a.x + b.x) / 2} ${b.y}, ${b.x} ${b.y}`} fill="none" stroke="#365269" strokeWidth="1.5" />;
        })}
      </svg>
      {shown.map((item, index) => <button key={item.candidate_id} style={{ left: positions[index].x, top: positions[index].y }} title={item.mutation_summary ?? item.fail_gate ?? item.status} aria-pressed={item.candidate_id === selected} data-result={item.status} onClick={() => choose(item.candidate_id)}>{item.candidate_id}</button>)}
    </div></div> : <div className="lineage-empty">The first evaluated design will appear here.</div>}
  </div>;
}

const emptyStages: Stage[] = [];
function Forge({ feed, selected, choose, replaying }: { feed: Feed; selected?: string; choose: (value: string) => void; replaying: boolean }) {
  const { snapshot, history, status } = feed;
  const stages = snapshot?.pipeline_stages ?? emptyStages;
  const seats = snapshot?.agent_seats ?? [];
  return <section className="pane forge-pane" aria-labelledby="flow-title">
    <PaneHeader icon={<Activity size={18} />} title="Agent Forge">
      <span className="pane-meta" id="flow-title">Flow map</span>
    </PaneHeader>
    <div className="flow-body">
      <div className="seats">
        {seats.length ? seats.map((seat) => (
          <div className="seat" key={seat.id} title={[seat.current_hypothesis, seat.active_parent_id && `Parent ${seat.active_parent_id}`].filter(Boolean).join(' · ')}>
            <i className={(status === 'LIVE' || replaying) && seat.state !== 'idle' ? 'active' : ''}></i>
            <span><strong>{seat.role}</strong><small>{seat.state}{seat.tokens_per_sec ? ` · ${format(seat.tokens_per_sec)} tok/s` : ''}</small></span>
          </div>
        )) : <div className="seat"><i></i><span><strong>Optimization agent</strong><small>Awaiting telemetry</small></span></div>}
        <span className="model">{snapshot?.model_display_name ?? ''}</span>
      </div>
      <div className="stage-board">
        <Traces stages={stages} connected={status === 'LIVE' || replaying} />
        {Object.entries(stageNames).map(([id, name]) => {
          const stage = stages.find((current) => current.id === id);
          return <div key={id} className="stage" data-stage={stage?.status ?? 'idle'} title={stage?.detail}>
            <i></i><strong>{name}</strong><small>{stage?.candidate_id ? `${stage.candidate_id} · ` : ''}{stage?.elapsed_s === undefined || stage.status === 'idle' ? (stage?.status ?? 'idle') : `${format(stage.elapsed_s, 1)} s`}</small>
          </div>;
        })}
      </div>
    </div>
    <Lineage items={history} selected={selected} choose={choose} baseline={!!snapshot?.d0_baseline} />
  </section>;
}

const filters: { label: string; value: 'all' | Line['channel'] }[] = [
  { label: 'All', value: 'all' }, { label: 'Thought', value: 'thought' }, { label: 'Diff', value: 'diff' },
  { label: 'EDA', value: 'eda' }, { label: 'Gate', value: 'gate' },
];
function Terminal({ feed }: { feed: Feed }) {
  const [filter, setFilter] = useState('all');
  const [follow, setFollow] = useState(true);
  const scroll = useRef<HTMLDivElement>(null);
  const lines = feed.lines.filter((line) => filter === 'all' || line.channel === filter);
  const { context_tokens: tokens, handoff_limit_tokens: limit, handoff_count: handoffs } = feed.snapshot ?? {};
  const runningStage = feed.snapshot?.pipeline_stages?.findLast((stage) => stage.status === 'running');
  const activeSeat = feed.snapshot?.agent_seats?.find((seat) => seat.state !== 'idle');
  const activity = runningStage
    ? [runningStage.candidate_id, `${stageNames[runningStage.id]} running`].filter(Boolean).join(' · ')
    : activeSeat && `${activeSeat.role} · ${activeSeat.state}`;
  const showActivity = filter === 'all' && feed.status === 'LIVE' && activity;
  useEffect(() => { if (follow && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [lines.length, follow, filter, feed.lines]);
  return <section className="pane terminal-pane">
    <PaneHeader icon={<TerminalSquare size={18} />} title="Agent Terminal">
      <button className="mini-toggle" aria-pressed={follow} onClick={() => setFollow(!follow)}>{follow ? 'Following' : 'Scroll paused'}</button>
    </PaneHeader>
    <div className="segmented terminal-filters" aria-label="Terminal channel">
      {filters.map(({ label, value }) => <button key={value} aria-pressed={value === filter} onClick={() => setFilter(value)}>{label}</button>)}
    </div>
    <div className="terminal-log" role="log" aria-live={feed.status === 'LIVE' ? 'polite' : 'off'} ref={scroll}>
      {lines.length ? lines.map((line, index) => <div className="log-line" key={`${line.ts}-${index}`} data-channel={line.channel}><time>{line.ts?.slice(11, 19) ?? ''}</time><b>{line.channel}</b><span>{line.text}</span></div>)
        : showActivity ? <p className="terminal-activity"><strong>Status</strong> {activity}</p>
          : <p className="terminal-empty"><span aria-hidden="true">›</span> {filter === 'all' ? 'Awaiting agent events.' : 'No events in this channel.'}</p>}
    </div>
    <div className="context"><span>Context</span><progress value={tokens ?? 0} max={limit || 1} aria-label="Context window used" /><span>{tokens !== undefined && limit ? `${format(tokens, 0)} / ${format(limit, 0)}` : '—'}</span><span>Soft handoffs {handoffs ?? '—'}</span></div>
  </section>;
}

const metrics: [string, keyof Metrics, string, number][] = [
  ['FoM', 'fom', '×', 4], ['IPC', 'ipc', '', 3], ['Throughput', 'ips_mips', 'MIPS', 2], ['SS Fmax', 'fmax_ss_mhz', 'MHz', 2],
  ['Die area', 'die_area_um2', 'µm²', 0], ['Transistors', 'transistor_count', '', 0], ['VCD power', 'power_mw', 'mW', 3], ['EPI', 'epi_pj', 'pJ/inst', 3],
];

function Chart({ history, baseline, mode, choose }: { history: Candidate[]; baseline?: Metrics | null; mode: 'history' | 'pareto'; choose: (id: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const chooseRef = useRef(choose);
  chooseRef.current = choose;
  const recorded = history.filter((item) => item.candidate_id !== 'D0');
  const qualified = recorded.filter((item) => item.status === 'qualified' && Number.isFinite(item.fom));
  const paretoRows = qualified.filter((item) => [item.ips_mips, item.epi_pj, item.ipc, item.fmax_ss_mhz, item.die_area_um2].every(Number.isFinite));
  const onFront = (a: Candidate) => !paretoRows.some((b) => b !== a && b.ipc! >= a.ipc! && b.fmax_ss_mhz! >= a.fmax_ss_mhz! && b.epi_pj! <= a.epi_pj! && b.die_area_um2! <= a.die_area_um2! && (b.ipc! > a.ipc! || b.fmax_ss_mhz! > a.fmax_ss_mhz! || b.epi_pj! < a.epi_pj! || b.die_area_um2! < a.die_area_um2!));
  const base: Candidate = { candidate_id: 'D0', iter: 0, ...baseline };
  const points = mode === 'history'
    ? [...(Number.isFinite(baseline?.fom) ? [base] : []), ...recorded].map((item, index) => ({ item, x: item.iter ?? index + 1, y: item.fom ?? null, front: false })).sort((a, b) => a.x - b.x)
    : [...(Number.isFinite(baseline?.ips_mips) && Number.isFinite(baseline?.epi_pj) ? [base] : []), ...paretoRows]
      .map((item) => ({ item, x: item.epi_pj!, y: item.ips_mips ?? null, front: item.candidate_id !== 'D0' && onFront(item) })).sort((a, b) => a.x - b.x);
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const chartKey = JSON.stringify(points.map(({ item, x, y, front }) => [item.candidate_id, x, y, front]));

  useEffect(() => {
    const container = root.current;
    const rows = pointsRef.current;
    if (!container || !rows.some((row) => row.y !== null)) return;
    const plot = new uPlot({
      height: 148, width: container.clientWidth, padding: [10, 12, 0, 0],
      cursor: { drag: { setScale: false } },
      scales: { x: { time: false } },
      axes: [
        { stroke: '#9eb1c0', grid: { stroke: '#25394a' }, ticks: { stroke: '#25394a' }, size: 29, font: '11px IBM Plex Mono' },
        { stroke: '#9eb1c0', grid: { stroke: '#25394a' }, ticks: { stroke: '#25394a' }, size: 43, font: '11px IBM Plex Mono', space: 34 },
      ],
      legend: { show: false },
      series: [
        {},
        { stroke: '#f08a4b', width: 2, spanGaps: true, paths: mode === 'pareto' ? () => null : undefined, points: { show: true, size: 8, fill: '#f08a4b' } },
        ...(mode === 'pareto' ? [{ stroke: '#4adbc0', width: 1, paths: () => null, points: { show: true, size: 8, fill: '#4adbc0' } }] : []),
      ],
      hooks: { ready: [(instance) => instance.over.addEventListener('click', (event) => {
        const bounds = instance.over.getBoundingClientRect();
        const aimX = event.clientX - bounds.left;
        const aimY = event.clientY - bounds.top;
        let nearest: string | undefined;
        let tolerance = Number.POSITIVE_INFINITY;
        for (const row of rows) {
          const dx = instance.valToPos(row.x, 'x') - aimX;
          const dy = mode === 'pareto' && row.y !== null ? instance.valToPos(row.y, 'y') - aimY : 0;
          const distance = Math.hypot(dx, dy);
          if (distance < tolerance) {
            tolerance = distance;
            nearest = row.item.candidate_id;
          }
        }
        if (nearest) chooseRef.current(nearest);
      })] },
    }, [
      rows.map((row) => row.x), rows.map((row) => mode === 'pareto' && row.front ? null : row.y),
      ...(mode === 'pareto' ? [rows.map((row) => row.front ? row.y : null)] : []),
    ] as uPlot.AlignedData, container);
    const observer = new ResizeObserver(() => plot.setSize({ height: 148, width: container.clientWidth }));
    observer.observe(container);
    return () => { observer.disconnect(); plot.destroy(); };
  }, [chartKey, mode]);
  const hasData = points.some((point) => point.y !== null);
  const missingScores = mode === 'history' ? recorded.filter((item) => item.fom == null).slice(-5) : [];
  return <div className="chart-box">
    <div className="chart-layer" ref={root} aria-label={mode === 'history' ? 'Candidate figure of merit by iteration' : 'Throughput versus energy per instruction'} />
    {!hasData && <span className="chart-empty">{mode === 'history' ? 'No signed-off FoM to plot.' : 'No qualified Pareto points yet.'}</span>}
    <div className="chart-axis"><span>{mode === 'history' ? 'FoM · ×' : 'Throughput · MIPS'}</span><span>{mode === 'history' ? 'Iteration' : 'Energy · pJ/inst'}</span></div>
    {missingScores.length > 0 && <div className="missing-scores"><span>Unscored</span>{missingScores.map((item) =>
      <button key={item.candidate_id} onClick={() => chooseRef.current(item.candidate_id)} title={item.fail_gate ?? item.status}>{item.candidate_id}</button>)}</div>}
  </div>;
}

function Stats({ feed, candidate, choose }: { feed: Feed; candidate?: Candidate; choose: (id: string) => void }) {
  const [mode, setMode] = useState<'history' | 'pareto'>('history');
  const baseline = feed.snapshot?.d0_baseline;
  const champion = feed.snapshot?.champion;
  const defaultCandidate = champion ?? undefined;
  const viewed = candidate ?? defaultCandidate;
  return <section className="pane stats-pane">
    <PaneHeader icon={<ChartNoAxesCombined size={17} />} title="Silicon metrics">
      {viewed?.strict_pareto && <span className="strict">Strict Pareto</span>}
      <span className="pane-meta">{viewed?.candidate_id || 'Champion'} vs D0</span>
    </PaneHeader>
    <div className="metrics-grid">
      {metrics.map(([name, field, unit, digits]) => {
        const value = viewed?.[field] as number | undefined;
        const base = baseline?.[field] as number | undefined;
        return <div className="metric" key={field}><span>{name}</span><strong>{format(value, digits)}{Number.isFinite(value) && unit && <small> {unit}</small>}</strong><small>D0 {format(base, digits)}</small></div>;
      })}
    </div>
    <div className="chart-control">
      <div className="segmented" aria-label="Performance chart">
        <button aria-pressed={mode === 'history'} onClick={() => setMode('history')}>History</button>
        <button aria-pressed={mode === 'pareto'} onClick={() => setMode('pareto')}>Pareto frontier</button>
      </div>
      {viewed?.status && viewed.status !== 'qualified' && <span className="pane-meta">{viewed.fail_gate ?? viewed.status.replace('_', ' ')}</span>}
    </div>
    <Chart history={feed.history} baseline={baseline} mode={mode} choose={choose} />
  </section>;
}

export default function Cockpit() {
  const current = useFeed();
  const events = current.status === 'ARCHIVE REPLAY' ? current.archiveEvents : undefined;
  const [playing, setPlaying] = useState(false);
  const [cursor, setCursor] = useState<number>();
  const eventCount = events?.length ?? 0;
  const replaying = playing && cursor !== undefined && cursor < eventCount;
  const feed = useMemo(() => {
    if (cursor === undefined || !events || !current.snapshot) return current;
    const start = {
      ...current,
      lines: [],
      snapshot: { ...current.snapshot, agent_seats: [], pipeline_stages: [], context_tokens: 0, handoff_count: 0 },
    };
    return events.slice(0, cursor).reduce<Feed>((entry, event) => applyEvent(entry, event), start);
  }, [cursor, current, events]);

  useEffect(() => {
    if (!replaying) return;
    const timer = window.setTimeout(() => setCursor((frame) => (frame ?? 0) + 1), 430);
    return () => window.clearTimeout(timer);
  }, [cursor, replaying]);

  function toggleReplay() {
    if (replaying) { setPlaying(false); return; }
    if (cursor === undefined || cursor >= eventCount) setCursor(0);
    setPlaying(true);
  }

  const { snapshot, status } = feed;
  const [selection, setSelection] = useState<{ id: string; source: string }>();
  const [showBenchmark, setShowBenchmark] = useState(false);
  const [layoutControlsReady, setLayoutControlsReady] = useState(false);
  useEffect(() => setLayoutControlsReady(true), []);
  const runSource = JSON.stringify([feed.source, snapshot?.run_id]);
  const selected = selection?.source === runSource ? selection?.id : undefined;
  const champion = snapshot?.champion ?? undefined;
  const candidate = selected === 'D0' && snapshot?.d0_baseline
    ? { candidate_id: 'D0', ...snapshot.d0_baseline }
    : selected ? feed.history.find((item) => item.candidate_id === selected) ?? champion : champion;
  const partial = !candidate && !snapshot?.d0_baseline && !selected ? snapshot?.archive_layout : undefined;
  const report = candidate ?? (snapshot?.d0_baseline ? { candidate_id: 'D0', ...snapshot.d0_baseline } : partial ?? undefined);
  const manifestPath = selected && selected !== 'D0' ? candidate?.layout_manifest_url : report?.layout_manifest_url ?? snapshot?.d0_baseline?.layout_manifest_url;
  const choose = (id: string) => {
    setSelection({ id, source: runSource });
    setShowBenchmark(false);
  };

  useEffect(() => {
    const nav = document.getElementById('nav-status');
    const label = nav?.querySelector('span');
    if (!nav || !label) return;
    nav.dataset.status = status.toLowerCase().replace(' ', '-');
    label.textContent = status === 'LIVE' ? `LIVE · Iter #${snapshot?.iteration ?? 0}${Number.isFinite(champion?.fom) ? ` · ${format(champion?.fom, 2)}×` : ''}` : status;
  }, [status, snapshot?.iteration, champion?.fom]);
  useEffect(() => {
    const roundSeconds = snapshot?.last_iteration_elapsed_s ?? snapshot?.round_seconds;
    if (Number.isFinite(roundSeconds) && (roundSeconds ?? 0) > 0) document.documentElement.dataset.roundSeconds = String(roundSeconds);
    else delete document.documentElement.dataset.roundSeconds;
  }, [snapshot?.last_iteration_elapsed_s, snapshot?.round_seconds]);

  return <div className="cockpit">
    <div className="cockpit-strip">
      <div><Radio size={15} /><span data-livemode={status}>{status}</span>
        {!!eventCount && <button className="replay-button" type="button" onClick={toggleReplay} aria-label={replaying ? 'Pause archive playback' : 'Play archive events'}>
          {replaying ? <Pause size={14} /> : <Play size={14} />}<span>{replaying ? 'Pause' : 'Play events'}</span>
        </button>}
      </div>
      <div className="cockpit-strip-detail"><Cpu size={15} /><span>RV32IMC</span>{snapshot?.run_id && <span className="run-id" title={snapshot.run_id}>{snapshot.run_id}</span>}</div>
    </div>
    <div className="cockpit-grid">
      <Terminal feed={feed} />
      <section className="pane layout-pane">
        <PaneHeader icon={<Layers3 size={18} />} title="RustLayout">
          <span className={!showBenchmark && partial ? 'pane-meta partial-layout' : 'pane-meta'} title={showBenchmark ? undefined : partial?.summary}>
            {showBenchmark ? 'IHP SG13G2' : partial ? `${partial.candidate_id} · UNQUALIFIED` : report?.candidate_id ?? 'GDS workbench'}
          </span>
        </PaneHeader>
        <div className="layout-source">
          <div className="segmented" role="group" aria-label="Layout design">
            <button type="button" disabled={!layoutControlsReady} aria-pressed={!showBenchmark} onClick={() => setShowBenchmark(false)}>Core candidate</button>
            <button type="button" disabled={!layoutControlsReady} aria-pressed={showBenchmark} onClick={() => setShowBenchmark(true)}>Ibex + SRAM</button>
          </div>
        </div>
        <div className="layout-dataset" hidden={showBenchmark}>
          <LayoutView source={feed.source} path={manifestPath} candidate={report} />
        </div>
        {showBenchmark && <LayoutView source={asset('benchmarks/ihp-ibex-sram/')} path="layout_manifest.json" benchmark />}
      </section>
      <Forge feed={feed} selected={report?.candidate_id} choose={choose} replaying={replaying} />
      <Stats feed={feed} candidate={candidate} choose={choose} />
    </div>
  </div>;
}
