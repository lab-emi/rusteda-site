import { useEffect, useRef, useState } from 'react';
import { format, stageNames, type Feed, type Line } from '../lib/live';

const filters: { label: string; value: 'all' | Line['channel'] }[] = [
  { label: 'All', value: 'all' }, { label: 'Thought', value: 'thought' }, { label: 'Diff', value: 'diff' },
  { label: 'EDA', value: 'eda' }, { label: 'Gate', value: 'gate' },
];

// These are the launcher’s public SAFE_TOOL event labels, not tool arguments.
const toolLabels = new Map([
  ['thought:Inspecting the candidate RTL', 'read'],
  ['diff:Editing the candidate design', 'edit'],
  ['diff:Writing candidate design changes', 'write'],
  ['thought:Running a workspace command', 'bash'],
]);

export default function PiTerminal({ feed }: { feed: Feed }) {
  const [filter, setFilter] = useState('all');
  const [follow, setFollow] = useState(true);
  const scroll = useRef<HTMLDivElement>(null);
  const lines = feed.lines.filter((line) => filter === 'all' || line.channel === filter);
  const snapshot = feed.snapshot;
  const { context_tokens: tokens, handoff_limit_tokens: limit, handoff_count: handoffs } = snapshot ?? {};
  const runningStage = snapshot?.pipeline_stages?.findLast((stage) => stage.status === 'running');
  const activeSeat = snapshot?.agent_seats?.find((seat) => seat.state !== 'idle');
  const activity = runningStage
    ? [runningStage.candidate_id, `${stageNames[runningStage.id]} running`].filter(Boolean).join(' · ')
    : activeSeat && `${activeSeat.role} · ${activeSeat.state}`;
  const showActivity = filter === 'all' && feed.status === 'LIVE' && activity;
  const rate = activeSeat?.tokens_per_sec;
  const hasContext = typeof tokens === 'number' && Number.isFinite(tokens) &&
    typeof limit === 'number' && Number.isFinite(limit) && limit > 0;

  useEffect(() => {
    if (follow && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [lines.length, follow, filter, feed.lines]);

  return <section className="pane terminal-pane" aria-labelledby="pi-agent-title">
    <header className="pane-header">
      <h3 id="pi-agent-title"><span className="pi-terminal-mark" aria-hidden="true" />Pi Agent</h3>
      <button type="button" className="mini-toggle" aria-pressed={follow} onClick={() => setFollow(!follow)}>{follow ? 'Following' : 'Scroll paused'}</button>
    </header>
    <div className="segmented terminal-filters" role="group" aria-label="Terminal channel">
      {filters.map(({ label, value }) => <button type="button" key={value} aria-pressed={value === filter} onClick={() => setFilter(value)}>{label}</button>)}
    </div>
    <div className="terminal-log" role="log" aria-live={feed.status === 'LIVE' ? 'polite' : 'off'} ref={scroll}>
      {lines.length ? lines.map((line, index) => {
        const tool = toolLabels.get(`${line.channel}:${line.text}`);
        const framed = Boolean(tool) || line.channel !== 'thought';
        return <div className="log-line" data-channel={line.channel} data-framed={framed} data-level={line.level} key={`${line.ts}-${index}`}>
          <time dateTime={line.ts}>{line.ts?.slice(11, 19)}</time>
          <div className="pi-line">
            {tool ? <code className="pi-tool">{tool}</code>
              : line.channel !== 'thought' && <span className="pi-channel">{line.channel}</span>}
            <span className="pi-line-text">{line.text}</span>
          </div>
        </div>;
      }) : showActivity ? <p className="terminal-activity"><strong>Status</strong> {activity}</p>
        : <p className="terminal-empty">{filter === 'all' ? 'Awaiting agent events.' : 'No events in this channel.'}</p>}
    </div>
    <div className="pi-prompt"><span aria-hidden="true">›</span> Read-only</div>
    <footer className="pi-terminal-footer" aria-label="Public Pi session">
      {(snapshot?.run_id || snapshot?.model_display_name) && <div className="pi-session">
        {snapshot.run_id && <span className="pi-run" title={snapshot.run_id}>{snapshot.run_id}</span>}
        {snapshot.model_display_name && <span className="pi-model" title={snapshot.model_display_name}>{snapshot.model_display_name}</span>}
      </div>}
      <div className="pi-usage">
        {hasContext && <div className="pi-context">
          <span>Context</span>
          <progress value={tokens} max={limit} aria-label="Context before handoff" />
          <span>{format(tokens, 0)} / {format(limit, 0)}</span>
        </div>}
        {Number.isFinite(rate) && (rate ?? 0) > 0 && <span className="pi-rate">{format(rate, 1)} tok/s</span>}
        {Number.isSafeInteger(handoffs) && <span className="pi-handoffs">{handoffs} handoffs</span>}
      </div>
    </footer>
  </section>;
}
