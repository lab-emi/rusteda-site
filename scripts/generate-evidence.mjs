import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const upstream = process.argv[2];
if (!upstream) throw new Error('Usage: node scripts/generate-evidence.mjs <RustEDA checkout>');
const publicReceipts = new URL('../public/receipts/', import.meta.url);
mkdirSync(publicReceipts, { recursive: true });
const receipt = (path, name, submodule = '') => {
  const repo = join(resolve(upstream), submodule);
  const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const bytes = execFileSync('git', ['-C', repo, 'show', `${head}:${path}`]);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(new URL(name, publicReceipts), bytes);
  const project = submodule.split('/').at(-1) || 'RustEDA';
  return {
    data: JSON.parse(bytes.toString()),
    ref: {
      file: `receipts/${name}`,
      source: `https://github.com/lab-emi/${project}/blob/${head}/${path}`,
      sha256,
    },
  };
};
const common = 'docs/benchmarks/evidence/';
const three = [
  ['IHP SG13G2', 'ihp-repeated-signoff', 'Three paired quiet-host blocks. Two hard SRAMs, default LibreLane antenna repair. RustEDA passed all nine gates; the LibreLane arm failed timing.'],
  ['SKY130A', 'sky130-clean-single-binary', 'Three paired blocks. Clean non-PGO RustEDA binary and two OpenRAMs. Candidate had zero main DRC markers and 14 antenna markers. Reference had 13 antenna markers.'],
  ['GF180MCU D', 'gf180-repeated-signoff', 'Three paired blocks. One SRAM and metal fill. Both arms had zero antenna markers. RustEDA and LibreLane had one and three density violations, respectively.'],
];
const benchmarks = three.map(([pdk, slug, scope]) => {
  const item = receipt(`${common}ibex-three-pdk/${slug}.json`, `${slug}.json`);
  const comparison = item.data.phases.confirm.comparisons.gds;
  return {
    pdk, design: 'Ibex + SRAM', scope,
    rusteda: comparison.candidate.median, reference: comparison.reference.median,
    endpoint: 'RTL to GDS', ...item.ref,
  };
});
const multiple = receipt(`${common}multi-design/results.json`, 'multi-design.json');
for (const [design, pdk, key] of [
  ['PicoRV32', 'IHP SG13G2', 'ihp_picorv32_top'],
  ['AES', 'IHP SG13G2', 'ihp_aes_core'],
  ['SHA-256', 'IHP SG13G2', 'ihp_sha256_core'],
  ['SHA-256', 'SKY130A', 'sky130_sha256_core'],
]) {
  const target = multiple.data.targets[key];
  benchmarks.push({
    pdk, design, rusteda: target.rusteda.producer_wall_seconds, reference: target.librelane.producer_wall_seconds,
    endpoint: 'RTL to GDS',
    scope: `Single isolated-CPU run at ${target.clock_period_ns} ns with identical RTL, SDC, die/core area and independent gates. Passed ${target.rusteda.gates_passed} RustEDA gates and ${target.librelane.gates_passed} LibreLane gates.`,
    ...multiple.ref,
  });
}
const output = {
  benchmarks,
  hero: {
    flow: { file: benchmarks[0].file, source: benchmarks[0].source, sha256: benchmarks[0].sha256 },
    synthesis: receipt(`${common}ibex-host-20261113/modules/synthesis.json`, 'synthesis.json').ref,
    extraction: receipt('docs/benchmarks/results.json', 'extraction.json', 'modules/RustRCX').ref,
    layout: receipt('docs/benchmarks/receipt.json', 'layout.json', 'modules/RustLayout').ref,
  },
};
writeFileSync(new URL('../src/lib/evidence-data.json', import.meta.url), JSON.stringify(output, null, 2) + '\n');
