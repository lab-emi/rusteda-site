import { ArrowUpRight, FileCheck2, TimerReset } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { asset } from '../lib/site';
import { benchmarks, type Benchmark } from '../lib/evidence';
import { format } from '../lib/live';

const pdks = ['IHP SG13G2', 'SKY130A', 'GF180MCU D'] as const;
const designs = ['Ibex + SRAM', 'PicoRV32', 'AES', 'SHA-256'] as const;

function Bars({ item }: { item: Benchmark }) {
  const max = Math.max(item.rusteda, item.reference);
  const ratio = item.reference / item.rusteda;
  return <div className="comparison">
    <div className="comparison-heading">
      <div><h3>{item.design}</h3><span>{item.endpoint} wall time</span></div>
      <strong>{format(ratio)}×</strong>
    </div>
    <div className="bar-list">
      {[['RustEDA', item.rusteda], ['LibreLane', item.reference]].map(([name, seconds]) => <div className="bar-row" key={name}>
        <div><span>{name}</span><strong>{format(Number(seconds), 1)} s</strong></div>
        <div className="bar-track"><i data-series={name} style={{ width: `${Number(seconds) / max * 100}%` }}></i></div>
      </div>)}
    </div>
    <details className="receipt">
      <summary><FileCheck2 size={16} /> Measurement receipt</summary>
      <div><p>{item.scope}</p><p><span>Receipt SHA-256</span><code>{item.sha256}</code></p>
        <div className="receipt-links"><a href={asset(item.file)}>Receipt JSON <ArrowUpRight size={14} /></a><a href={item.source}>Pinned source <ArrowUpRight size={14} /></a></div>
      </div>
    </details>
  </div>;
}

function Calculator({ item, hydrated }: { item?: Benchmark; hydrated: boolean }) {
  const [portion, setPortion] = useState(65);
  const [elapsed, setElapsed] = useState<number>();
  const control = useId();
  const benchmark = item ?? benchmarks[0];
  const engineSpeed = benchmark.reference / benchmark.rusteda;
  const mix = 1 / (1 - portion / 100 + portion / 100 / engineSpeed);
  // The fraction is measured against the projected reference workflow.
  const rusteda24 = elapsed ? Math.floor(86400 / elapsed) : undefined;
  const reference24 = elapsed ? Math.floor(86400 / (elapsed * mix)) : undefined;

  useEffect(() => {
    const root = document.documentElement;
    const update = () => {
      const seconds = Number(root.dataset.roundSeconds);
      setElapsed(Number.isFinite(seconds) && seconds > 0 ? seconds : undefined);
    };
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['data-round-seconds'] });
    update();
    return () => observer.disconnect();
  }, []);

  return <section className="calculator">
    <div className="calc-header"><TimerReset size={19} /><h3>Iteration speedup</h3></div>
    <div className="calc-multiplier"><strong>{format(mix)}×</strong><span>Projected loop speedup</span></div>
    <div className="calc-range">
      <label htmlFor={control}>Share of reference loop spent in RTL to GDS</label>
      <input id={control} type="range" min="0" max="100" value={portion} disabled={!hydrated} onChange={(event) => setPortion(event.currentTarget.valueAsNumber)} />
      <output htmlFor={control}>{portion}%</output>
    </div>
    <div className="calc-results">
      <div><span>RustEDA / 24 h</span><strong>{format(rusteda24, 0)}</strong></div>
      <div><span>LibreLane / 24 h</span><strong>{format(reference24, 0)}</strong></div>
    </div>
    <p className="calc-note">{elapsed ? `Measured RustEDA round: ${format(elapsed, 1)} s. LibreLane rounds are projected by Amdahl’s law.` : 'A measured demo round is needed to estimate iterations per day.'}{!item ? ' Speed ratio uses the IHP Ibex receipt.' : ''}</p>
  </section>;
}

export default function Explorer() {
  const [hydrated, setHydrated] = useState(false);
  const [pdk, setPdk] = useState<(typeof pdks)[number]>(pdks[0]);
  const [design, setDesign] = useState<(typeof designs)[number]>(designs[0]);
  const item = benchmarks.find((result) => result.pdk === pdk && result.design === design);
  useEffect(() => setHydrated(true), []);
  return <div className="explorer">
    <div className="explorer-main">
      <div className="explorer-filters">
        <div className="segmented" aria-label="Process design kit">
          {pdks.map((choice) => <button disabled={!hydrated} aria-pressed={pdk === choice} key={choice} onClick={() => setPdk(choice)}>{choice}</button>)}
        </div>
        <div className="segmented" aria-label="Benchmark design">
          {designs.map((choice) => <button disabled={!hydrated} aria-pressed={design === choice} key={choice} onClick={() => setDesign(choice)}>{choice}</button>)}
        </div>
      </div>
      {item ? <Bars item={item} /> : <div className="comparison unavailable"><FileCheck2 size={24} /><h3>{design} · {pdk}</h3><p>No paired receipt has been published for this combination.</p></div>}
    </div>
    <Calculator item={item} hydrated={hydrated} />
  </div>;
}
