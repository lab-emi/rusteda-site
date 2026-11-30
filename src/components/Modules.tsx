import { ArrowUpRight, ChevronsRight } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { asset, docs } from '../lib/site';

const modules = [
  { key: 'rustsys', name: 'RustSys', category: 'Logic synthesis', heading: 'Map RTL to gates.', body: 'Synthesize SystemVerilog into a technology-mapped netlist. Check equivalence with ABC CEC and reset-reachable FSM proofs.', href: 'modules/rustsys/', control: 'Mapping effort' },
  { key: 'rustroad', name: 'RustROAD', category: 'Physical design', heading: 'Place, clock and route.', body: 'Build a floorplan, place standard cells, synthesize the clock tree, route signals and stream out GDSII.', href: 'modules/rustroad/', control: 'Routing focus' },
  { key: 'rustrcx', name: 'RustRCX', category: 'Parasitic extraction', heading: 'Extract what the wires do.', body: 'Recognize devices and extract distributed resistance and capacitance from layout, with 2.5D, 3D-FD and 3D-BEM engines.', href: 'modules/rustrcx/', control: 'Interconnect height' },
  { key: 'ruststa', name: 'RustSTA', category: 'Static timing', heading: 'Trace the critical path.', body: 'Propagate timing through Liberty arcs and extracted SPEF parasitics. Inspect setup and hold across timing corners.', href: 'modules/ruststa/', control: 'Clock period' },
  { key: 'rustlayout', name: 'RustLayout', category: 'Layout and XOR', heading: 'Inspect every mask.', body: 'Open GDSII and OASIS with GPU rendering, hierarchy-aware navigation and visual XOR. Compare the two published IHP benchmark layouts below.', href: 'modules/rustlayout/', control: 'Layout comparison' },
  { key: 'rustspice', name: 'RustSpice', category: 'Circuit simulation', heading: 'Simulate. Then differentiate.', body: 'Solve analog operating points and transient waveforms. Use adjoint differentiation to compute device sensitivities.', href: 'modules/rustspice/', control: 'Excitation' },
  { key: 'rusteda', name: 'Flow', category: 'Orchestration', heading: 'Reproduce each design stage.', body: 'Compose the engines into a pinned flow with machine-readable stage receipts, executable hashes and complete provenance.', href: 'flows/', control: 'Flow checkpoint' },
  { key: 'rusteda-studio', name: 'Studio', category: 'Workbench', heading: 'Cross-probe through the design.', body: 'Move between design hierarchy, physical layout and timing paths in a shared workbench.', href: 'workbench/', control: 'Cross-probe focus' },
  { key: 'rusteda-common', name: 'Common', category: 'Shared foundation', heading: 'Share the design database.', body: 'Reuse typed netlist and technology stores, analysis infrastructure and stable JSON interfaces across native engines.', href: 'shared-foundation/', control: 'Store plane' },
] as const;
type Module = (typeof modules)[number];
type Point = [number, number];
const copper = '#f08a4b';
const mint = '#4adbc0';
const slate = '#50728a';

function drawModule(context: CanvasRenderingContext2D, key: Module['key'], value: number, threeD: boolean) {
  const line = (coords: Point[], color = slate, width = 2) => {
    context.beginPath();
    coords.forEach(([x, y], i) => i ? context.lineTo(x, y) : context.moveTo(x, y));
    context.strokeStyle = color;
    context.lineWidth = width;
    context.stroke();
  };
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    context.strokeStyle = color;
    context.lineWidth = 1.5;
    context.strokeRect(x, y, w, h);
  };
  const dot = (x: number, y: number, color: string) => {
    context.beginPath();
    context.arc(x, y, 4, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
  };
  if (key === 'rustsys') {
    const columns: Point[][] = [[[30, 55], [30, 88], [30, 121]], [[108, 63], [108, 112]], [[194, 88], [194, 121]], [[270, 103], [270, 128]]];
    columns.slice(0, -1).forEach((column, c) => column.forEach(([x, y], i) => {
      const dest = columns[c + 1][i % 2];
      line([[x, y], [x + 36, y], [x + 36, dest[1]], dest], c <= value / 36 ? copper : slate);
      if (i !== 1) line([[x + 21, y], [x + 21, columns[c + 1][1][1]], columns[c + 1][1]]);
    }));
    columns.flat().forEach(([x, y], i) => { rect(x - 8, y - 8, 16, 16, i < 3 ? copper : mint); dot(x, y, i < 3 ? copper : mint); });
  } else if (key === 'rustroad' || key === 'rusteda-studio') {
    for (let i = 0; i < 50; i++) {
      const x = 26 + (i % 10) * 25; const y = 37 + Math.floor(i / 10) * 24;
      rect(x, y, 20, 13, i % 3 === 0 ? '#385e73' : '#294358');
    }
    const column = Math.round(value / 100 * 8);
    line([[34, 163], [34, 58], [44 + column * 25, 58], [44 + column * 25, 130], [259, 130], [259, 52]], copper, 2.5);
    line([[141, 165], [141, 88], [226, 88], [226, 36]], mint, 2.5);
    dot(44 + column * 25, 58, copper);
    dot(226, 88, mint);
  } else if (key === 'rustrcx') {
    const delta = value * 0.48;
    const shifted = threeD ? 53 : 0;
    const plane = (x: number, y: number, color: string) => line([[x, y], [x + 119, y], [x + 119 + shifted, y - shifted / 2.7], [x + shifted, y - shifted / 2.7], [x, y]], color, 2);
    plane(59, 132, mint);
    plane(86, 102 - delta, copper);
    for (let x = 96; x < 180; x += 14) line([[x, 122], [x + (threeD ? 20 : 0), 105 - delta]], '#658094', 1);
    line([[145, 132], [145, 102 - delta]], '#9eb1c0', 1);
  } else if (key === 'ruststa') {
    const deadline = 136 + value * 1.28;
    line([[deadline, 21], [deadline, 153]], mint, 1.5);
    let start = 28;
    [32, 47, 51, 38].forEach((span, i) => {
      const y = 32 + i * 33;
      rect(start, y, span, 17, start + span > deadline ? copper : '#8aa0af');
      if (i < 3) line([[start + span, y + 8], [start + span, y + 40]]);
      start += span;
    });
  } else if (key === 'rustspice') {
    const amp = 35 + value * 0.46;
    const curve: Point[] = Array.from({ length: 90 }, (_, i) => {
      const x = 22 + i * 3;
      const t = Math.max(0, i - 17);
      return [x, 131 - amp * (1 - Math.exp(-t / 10)) + Math.sin(t * 0.43) * 10 * Math.exp(-t / 11)];
    });
    line([[22, 131], [70, 131], [70, 36], [286, 36]], slate, 1.5);
    line(curve, mint, 2.5);
    const at = curve[28];
    line([[at[0] - 30, at[1] + amp * 0.33], [at[0] + 30, at[1] - amp * 0.33]], copper, 2);
    dot(...at, copper);
  } else if (key === 'rusteda') {
    const selected = Math.round(value / 25);
    for (let i = 0; i < 5; i++) {
      const x = 28 + i * 57; const y = i % 2 ? 82 : 105;
      if (i < 4) line([[x, y], [x + 29, y], [x + 29, i % 2 ? 105 : 82], [x + 57, i % 2 ? 105 : 82]], i < selected ? mint : slate);
      rect(x - 13, y - 13, 26, 26, selected === i ? copper : slate);
      dot(x, y, i <= selected ? mint : slate);
    }
  } else {
    const selected = Math.round(value / 50);
    for (let i = 0; i < 3; i++) {
      const x = 50 + i * 26; const y = 105 - i * 27;
      const color = i === selected ? copper : i < selected ? mint : slate;
      line([[x, y], [x + 110, y + 16], [x + 165, y - 5], [x + 55, y - 20], [x, y]], color, 2);
      for (let n = 1; n <= 3; n++) line([[x + n * 27, y + n * 4], [x + 55 + n * 27, y - 20 + n * 4]], color, 1);
    }
  }
}

function ModuleGraphic({ current, value, threeD }: { current: Module; value: number; threeD: boolean }) {
  const node = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = node.current?.getContext('2d');
    if (!context) return;
    context.setTransform(2, 0, 0, 2, 0, 0);
    context.clearRect(0, 0, 310, 182);
    drawModule(context, current.key, value, threeD);
  }, [current, value, threeD]);
  return <canvas width="620" height="364" ref={node} aria-label={`Interactive ${current.category.toLowerCase()} illustration`} role="img" />;
}

export default function Modules() {
  const [hydrated, setHydrated] = useState(false);
  const [active, setActive] = useState(0);
  const [value, setValue] = useState(50);
  const [threeD, setThreeD] = useState(false);
  const current = modules[active];
  const id = useId();
  const isLayout = current.key === 'rustlayout';
  useEffect(() => setHydrated(true), []);

  return <div className="module-board">
    <div className="silicon-bus" aria-label="Silicon pipeline">
      {modules.map((module, index) => <button type="button" key={module.key} disabled={!hydrated} aria-pressed={active === index} onClick={() => { setActive(index); setValue(50); }}>
        <img src={asset(`brand/${module.key}-logo.svg`)} width="40" height="40" loading="lazy" alt="" />
        <span>{module.name}</span>
      </button>)}
    </div>
    <div className="module-detail">
      <div className="module-copy">
        <div className="eyebrow">{current.category}</div>
        <h3>{current.heading}</h3>
        <p>{current.body}</p>
        <a className="button secondary" href={docs + current.href}>Read the docs <ArrowUpRight size={17} aria-hidden="true" /></a>
      </div>
      <div className="module-viz">
        <div className="module-viz-top">
          <span>{isLayout ? 'Published IHP layout pair' : 'Interactive schematic'}</span>
          {current.key === 'rustrcx' && <div className="segmented" aria-label="Extraction view"><button disabled={!hydrated} aria-pressed={!threeD} onClick={() => setThreeD(false)}>2.5D</button><button disabled={!hydrated} aria-pressed={threeD} onClick={() => setThreeD(true)}>3D</button></div>}
          {isLayout && <a href={asset('receipts/ibex-layout-pair.json')}>Receipt <ArrowUpRight size={13} aria-hidden="true" /></a>}
        </div>
        <div className="module-image">
          {isLayout ? <div className="compare-dies" style={{ '--split': `${value}%` } as React.CSSProperties}>
            <img src={asset('media/ibex-ihp-librelane.webp')} alt="LibreLane output of the published Ibex + SRAM comparison" />
            <img src={asset('media/ibex-ihp-rusteda.webp')} alt="RustEDA output of the published Ibex + SRAM comparison" />
            <i aria-hidden="true"></i>
          </div> : <ModuleGraphic current={current} value={value} threeD={threeD} />}
        </div>
        <div className="module-range">
          <label htmlFor={id}>{isLayout ? 'RustEDA' : current.control}</label>
          <input id={id} type="range" min="0" max="100" value={value} disabled={!hydrated} aria-label={current.control} onChange={(event) => setValue(event.currentTarget.valueAsNumber)} />
          <span>{isLayout ? 'LibreLane' : <ChevronsRight size={17} aria-hidden="true" />}</span>
        </div>
      </div>
    </div>
  </div>;
}
