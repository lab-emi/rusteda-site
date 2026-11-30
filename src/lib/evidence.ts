import data from './evidence-data.json';

export type Benchmark = (typeof data.benchmarks)[number];
export const benchmarks = data.benchmarks;
export const heroKpis = [
  { ...data.hero.flow, label: 'IHP Ibex RTL to GDS', show: '7.95×' },
  { ...data.hero.synthesis, label: 'RustSys synthesis', show: '33.8–47.4×' },
  { ...data.hero.extraction, label: 'RustRCX extraction', show: '18–229×' },
  { ...data.hero.layout, label: 'RustLayout GPU renderer', show: '400+ FPS' },
];
