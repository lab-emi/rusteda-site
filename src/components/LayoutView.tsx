import { Download, Focus, Minus, Plus, ScanLine } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { format, joinUrl, type Candidate, type Layer, type Manifest } from '../lib/live';

type ViewMode = 'layout' | 'xor' | 'path';
type Point = { x: number; y: number };
type View = { zoom: number; x: number; y: number };
const center: View = { zoom: 1, x: 0, y: 0 };
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));
const layerURL = (layer: Layer) => layer.url ?? layer.image_url ?? layer.transparent_url;
const modes: [ViewMode, string][] = [['layout', 'Layout'], ['xor', 'XOR vs D0'], ['path', 'Critical path']];

function coordinates(value: string | undefined, manifestUrl: string) {
  if (!value || !manifestUrl) return '';
  try {
    const url = /^\/?artifacts\//.test(value)
      ? joinUrl(manifestUrl.slice(0, manifestUrl.indexOf('/artifacts/')), value)
      : new URL(value, manifestUrl).href;
    return /^https?:\/\//.test(url) ? url : '';
  } catch { return ''; }
}

const getPath = (manifest?: Manifest) => Array.isArray(manifest?.critical_path_overlay)
  ? manifest.critical_path_overlay
  : manifest?.critical_path_overlay?.points ?? [];

export default function LayoutView({ source, path, candidate }: { source: string; path?: string; candidate?: Candidate }) {
  const [loaded, setLoaded] = useState<{ data: Manifest; url: string; path: string; source: string }>();
  const [failed, setFailed] = useState(false);
  const current = loaded?.path === path && loaded?.source === source ? loaded : undefined;
  const manifest = current?.data;
  const url = current?.url ?? '';
  const [mode, setMode] = useState<ViewMode>('layout');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [view, setView] = useState<View>(center);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [imageReady, setImageReady] = useState(false);
  const [imageError, setImageError] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const pointer = useRef(new Map<number, Point>());
  const images = useRef(new Map<string, HTMLImageElement>());
  const frame = useRef(0);
  const drawLatest = useRef<() => void>(() => {});
  const preview = coordinates(manifest?.preview_4k_webp, url);
  const xor = coordinates(manifest?.xor_vs_d0_webp, url);
  const tileUrl = (z: number, x: number, y: number) => {
    const template = manifest?.tile_pyramid?.url_template;
    return coordinates(template?.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)), url);
  };
  const overview = tileUrl(0, 0, 0) || preview;
  const pathPoints = getPath(manifest);
  const activeMode = mode === 'xor' && !xor || mode === 'path' && !pathPoints.length ? 'layout' : mode;

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    setImageReady(false);
    setImageError(false);
    setHidden(new Set());
    setView(center);
    setMode('layout');
    images.current.clear();
    if (path) {
      const manifestUrl = joinUrl(source, path);
      void fetch(manifestUrl, { signal: controller.signal }).then((response) => {
        if (!response.ok) throw new Error('Layout manifest unavailable');
        return response.json() as Promise<Manifest>;
      }).then((data) => {
        if (!controller.signal.aborted && Array.isArray(data.die_bbox_um) && data.die_bbox_um.length === 4) {
          setLoaded({ data, url: manifestUrl, path, source });
        }
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    }
    return () => controller.abort();
  }, [source, path]);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function scaleAt(zoom: number, at?: Point) {
    setView((previous) => {
      const next = clamp(zoom, 1, 32);
      const ratio = next / previous.zoom;
      const point = at ?? { x: 0, y: 0 };
      return {
        zoom: next,
        x: next === 1 ? 0 : clamp(point.x + (previous.x - point.x) * ratio, -size.width * next / 2, size.width * next / 2),
        y: next === 1 ? 0 : clamp(point.y + (previous.y - point.y) * ratio, -size.height * next / 2, size.height * next / 2),
      };
    });
  }

  const scaleLatest = useRef(scaleAt);
  scaleLatest.current = scaleAt;
  const viewLatest = useRef(view);
  viewLatest.current = view;

  useEffect(() => {
    const element = viewport.current;
    if (!element || !manifest) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const bounds = element.getBoundingClientRect();
      scaleLatest.current(viewLatest.current.zoom * Math.exp(-event.deltaY * 0.002), {
        x: event.clientX - bounds.left - bounds.width / 2,
        y: event.clientY - bounds.top - bounds.height / 2,
      });
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [manifest]);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!manifest || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const previous = pointer.current.get(event.pointerId);
    if (!manifest || !previous) return;
    const next = { x: event.clientX, y: event.clientY };
    pointer.current.set(event.pointerId, next);
    const peer = [...pointer.current.entries()].find(([id]) => id !== event.pointerId)?.[1];
    if (peer) {
      const before = Math.hypot(previous.x - peer.x, previous.y - peer.y);
      const now = Math.hypot(next.x - peer.x, next.y - peer.y);
      const bounds = event.currentTarget.getBoundingClientRect();
      if (before > 0) scaleAt(view.zoom * now / before, { x: (next.x + peer.x) / 2 - bounds.left - bounds.width / 2, y: (next.y + peer.y) / 2 - bounds.top - bounds.height / 2 });
      return;
    }
    if (view.zoom === 1) return;
    setView((old) => ({
      zoom: old.zoom,
      x: clamp(old.x + next.x - previous.x, -size.width * old.zoom / 2, size.width * old.zoom / 2),
      y: clamp(old.y + next.y - previous.y, -size.height * old.zoom / 2, size.height * old.zoom / 2),
    }));
  }

  const bounds = manifest?.viewport_bbox_um ?? manifest?.die_bbox_um ?? [0, 0, 1, 1];
  const aspect = Math.max(0.05, Math.min(20, Math.abs((bounds[2] - bounds[0]) / (bounds[3] - bounds[1])) || 1));
  const baseWidth = Math.min(size.width * 0.95, size.height * 0.94 * aspect);
  const baseHeight = baseWidth / aspect;
  const drawnWidth = baseWidth * view.zoom;
  const drawnHeight = baseHeight * view.zoom;
  const left = (size.width - drawnWidth) / 2 + view.x;
  const top = (size.height - drawnHeight) / 2 + view.y;
  const layers = manifest?.layers?.filter((layer) => layerURL(layer)) ?? [];

  function scheduleDraw() {
    if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; drawLatest.current(); });
  }

  drawLatest.current = () => {
    const surface = canvas.current;
    if (!surface) return;
    const context = surface.getContext('2d');
    if (!context) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const width = Math.round(size.width * dpr);
    const height = Math.round(size.height * dpr);
    if (surface.width !== width || surface.height !== height) {
      surface.width = width;
      surface.height = height;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    if (!manifest || drawnWidth <= 0) return;
    const image = (address: string, primary = false) => {
      if (!address) return;
      let file = images.current.get(address);
      if (!file) {
        if (images.current.size >= 192) {
          const oldest = images.current.keys().next().value;
          if (oldest) images.current.delete(oldest);
        }
        file = new Image();
        file.decoding = 'async';
        const request = file;
        file.onload = () => {
          if (images.current.get(address) !== request) return;
          if (primary) setImageReady(true);
          scheduleDraw();
        };
        file.onerror = () => {
          if (images.current.get(address) === request && primary) setImageError(true);
        };
        images.current.set(address, file);
        file.src = address;
      }
      if (file.complete && file.naturalWidth > 0) return file;
    };

    const full = image(activeMode === 'xor' ? xor : imageError ? preview : overview, true);
    const useLayers = activeMode !== 'xor' && hidden.size > 0 && layers.length > 0;
    if (useLayers) {
      for (const layer of layers) {
        if (hidden.has(layer.name)) continue;
        const bitmap = image(coordinates(layerURL(layer), url));
        if (bitmap) context.drawImage(bitmap, left, top, drawnWidth, drawnHeight);
      }
    } else if (full) context.drawImage(full, left, top, drawnWidth, drawnHeight);

    const pyramid = manifest.tile_pyramid;
    const resolution = Math.max(drawnWidth, drawnHeight) * dpr / (pyramid?.tile_size || 256);
    if (pyramid?.url_template && activeMode !== 'xor' && !useLayers && resolution > 1) {
      const z = clamp(Math.ceil(Math.log2(resolution)), 1, Math.min(12, pyramid.max_zoom));
      const dim = Math.pow(2, z);
      const tileWidth = drawnWidth / dim;
      const tileHeight = drawnHeight / dim;
      const startX = Math.max(0, Math.floor(-left / tileWidth));
      const stopX = Math.min(dim - 1, Math.floor((size.width - left) / tileWidth));
      const startY = Math.max(0, Math.floor(-top / tileHeight));
      const stopY = Math.min(dim - 1, Math.floor((size.height - top) / tileHeight));
      if ((stopX - startX + 1) * (stopY - startY + 1) <= 80) {
        for (let y = startY; y <= stopY; y++) {
          for (let x = startX; x <= stopX; x++) {
            const tile = image(tileUrl(z, x, y));
            if (tile) context.drawImage(tile, left + x * tileWidth, top + y * tileHeight, tileWidth + 0.6, tileHeight + 0.6);
          }
        }
      }
    }
    if (activeMode === 'path' && pathPoints.length) {
      context.beginPath();
      pathPoints.forEach(([x, y], index) => {
        const px = left + (x - bounds[0]) / (bounds[2] - bounds[0]) * drawnWidth;
        const py = top + (bounds[3] - y) / (bounds[3] - bounds[1]) * drawnHeight;
        if (index === 0) context.moveTo(px, py);
        else context.lineTo(px, py);
      });
      context.strokeStyle = '#f5f2ea';
      context.lineWidth = 3;
      context.shadowColor = '#f08a4b';
      context.shadowBlur = 10;
      context.stroke();
      context.shadowBlur = 0;
    }
  };

  useEffect(scheduleDraw, [view, size, manifest, hidden, activeMode, imageError]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const toggle = (name: string) => setHidden((previous) => {
    const next = new Set(previous);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    return next;
  });
  const fet = typeof manifest?.transistor_count === 'object' ? manifest?.transistor_count?.total : manifest?.transistor_count;
  const hud = [
    ['Die', manifest?.die_area_um2 ?? candidate?.die_area_um2, 'µm²'],
    ['Stdcells', manifest?.stdcell_area_um2 ?? candidate?.stdcell_area_um2, 'µm²'],
    ['FETs', fet ?? candidate?.transistor_count, ''],
  ] as const;
  const downloads = [['.gds', manifest?.download_gds_url], ['.rlay', manifest?.download_rlay_url]] as const;
  const emptyText = failed || imageError ? 'Layout image unavailable' : path && !imageReady ? 'Loading layout' : 'Awaiting a verified layout';

  return <>
    <div className="layout-toolbar">
      <div className="segmented" aria-label="Layout view">
        {modes.map(([id, label]) => <button key={id} aria-pressed={activeMode === id} disabled={id === 'xor' ? !xor : id === 'path' ? !pathPoints.length : false} onClick={() => setMode(id)}>{label}</button>)}
      </div>
      <div className="zoom-controls">
        <button aria-label="Zoom out" disabled={!manifest} onClick={() => scaleAt(view.zoom / Math.sqrt(2))}><Minus size={15} /></button>
        <button aria-label="Zoom in" disabled={!manifest} onClick={() => scaleAt(view.zoom * Math.sqrt(2))}><Plus size={15} /></button>
        <button aria-label="Reset layout zoom" disabled={!manifest} onClick={() => setView(center)}><Focus size={16} /></button>
      </div>
    </div>
    <div className="layout-body">
      <aside className="layout-layers" aria-label="Layout layers">
        <span>Layers</span>
        {layers.length ? layers.map((layer) => <label key={layer.name} title={layer.shape_count === undefined ? layer.name : `${layer.name} · ${format(layer.shape_count, 0)} shapes`}>
          <input type="checkbox" aria-label={layer.name} checked={!hidden.has(layer.name)} disabled={activeMode === 'xor'} onChange={() => toggle(layer.name)} />
          <i style={{ backgroundColor: layer.color }}></i><span>{layer.name === 'Polysilicon' ? 'Poly' : layer.name.replace(/^Top Metal /, 'Top M')}</span>
        </label>) : <small>Unavailable</small>}
      </aside>
      <div className="layout-viewport" ref={viewport} data-loaded={imageReady} data-zoom={view.zoom.toFixed(3)} data-manifest={!!manifest} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(event) => pointer.current.delete(event.pointerId)} onPointerCancel={(event) => pointer.current.delete(event.pointerId)} onLostPointerCapture={(event) => pointer.current.delete(event.pointerId)}>
        <canvas ref={canvas} aria-label="GDS mask layout canvas" />
        {!imageReady && <div className="layout-empty"><ScanLine size={40} strokeWidth={1} /><span>{emptyText}</span></div>}
        <dl className="layout-hud">
          {hud.map(([label, value, unit]) => <div key={label}><dt>{label}</dt><dd>{format(value, 0)} {Number.isFinite(value) && unit}</dd></div>)}
        </dl>
        {imageReady && overview && <div className="minimap" aria-label="Layout overview">
          <img src={imageError ? preview : overview} alt="" />
          <i style={{
            width: `${clamp(size.width / drawnWidth, 0, 1) * 100}%`, height: `${clamp(size.height / drawnHeight, 0, 1) * 100}%`,
            left: `${clamp(-left / drawnWidth, 0, 1) * 100}%`, top: `${clamp(-top / drawnHeight, 0, 1) * 100}%`,
          }}></i>
        </div>}
      </div>
    </div>
    <footer className="layout-footer">
      <span>{activeMode === 'xor' && manifest?.xor_stats ? `IoU ${format(manifest.xor_stats.iou, 4)}${candidate?.candidate_id === 'D0' ? ' · D0 self-check' : ''}` : `${Math.round(view.zoom * 100)}%`}</span>
      <div>{downloads.map(([label, address]) => {
        const href = coordinates(address, url);
        return href ? <a key={label} href={href} download title={label === '.gds' ? manifest?.gds_sha256 ?? candidate?.gds_sha256 : undefined}><Download size={14} />{label}</a> : <span key={label} aria-disabled="true"><Download size={14} />{label}</span>;
      })}</div>
    </footer>
  </>;
}
