import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const argument = process.argv[2];
if (!argument) throw new Error('Usage: npm run import:archive -- <public-snapshot-directory>');
const source = resolve(argument);
const target = fileURLToPath(new URL('../public/archive/', import.meta.url));
const index = fileURLToPath(new URL('../src/lib/archive-index.json', import.meta.url));
const temporary = join(dirname(resolve(target)), '.archive-' + randomUUID());
const previous = temporary + '-before';
const schema = 'rusteda.live.v1';
const validEvents = new Set(['seat_update', 'stage_pulse', 'terminal_line', 'candidate_result', 'champion_promoted', 'heartbeat']);
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
const exists = async (path) => lstat(path).then(() => true, () => false);

async function pick(...names) {
  for (const name of names) if (await exists(join(source, name))) return join(source, name);
  return undefined;
}

function hash(path) {
  return new Promise((resolveHash, reject) => {
    const digest = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => digest.update(chunk));
    stream.on('end', () => resolveHash(digest.digest('hex')));
    stream.on('error', reject);
  });
}

function reference(path, owner = '') {
  if (typeof path !== 'string' || !path || path.split('/').includes('..') || path.includes('\\') || path.includes('%') || path.includes('?') || path.includes('#') || /^\/\//.test(path) || /^[a-z]+:/i.test(path)) {
    throw new Error(`Archive URL is not local: ${path}`);
  }
  const relativePath = path.replace(/^\//, '');
  const resolved = /^artifacts\//.test(relativePath) ? relativePath : join(dirname(owner), relativePath);
  if (!/^artifacts\//.test(resolved) || resolved.includes('/../') || /(?:^|\/)\.\./.test(resolved) || isAbsolute(resolved)) {
    throw new Error(`Archive URL leaves artifacts directory: ${path}`);
  }
  return resolved;
}

async function copyArtifacts(from, to) {
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (!/^[A-Za-z0-9_.-]+$/.test(entry.name) || entry.name.startsWith('.')) throw new Error(`Unsupported artifact path: ${entry.name}`);
    const input = join(from, entry.name);
    const output = join(to, entry.name);
    if (entry.isDirectory()) await copyArtifacts(input, output);
    else if (entry.isFile() && /\.(?:json|txt|rlay|gds|webp|png)$/i.test(entry.name)) await copyFile(input, output);
    else throw new Error(`Unsupported artifact: ${input}`);
  }
}

async function checkManifest(path, gdsHash) {
  const manifestPath = reference(path);
  const manifest = await json(join(temporary, manifestPath));
  if (!Array.isArray(manifest.die_bbox_um) || manifest.die_bbox_um.length !== 4 || !manifest.die_bbox_um.every(Number.isFinite)) {
    throw new Error(`Invalid die bounding box: ${manifestPath}`);
  }
  const preview = manifest.preview_4k_webp;
  if (!preview) throw new Error(`Missing preview: ${manifestPath}`);
  const paths = [preview, manifest.xor_vs_d0_webp, manifest.download_gds_url, manifest.download_rlay_url,
    ...((manifest.layers ?? []).map((layer) => layer.url ?? layer.image_url ?? layer.transparent_url))].filter(Boolean);
  for (const artifact of paths) {
    const filename = reference(artifact, manifestPath);
    if (!(await lstat(join(temporary, filename))).isFile()) throw new Error(`Artifact is not a file: ${filename}`);
  }
  if (manifest.tile_pyramid?.url_template) {
    const { url_template: template, max_zoom: maximum } = manifest.tile_pyramid;
    if (!['{z}', '{x}', '{y}'].every((part) => template.includes(part)) || !Number.isInteger(maximum) || maximum < 0 || maximum > 8) {
      throw new Error(`Invalid tile pyramid: ${manifestPath}`);
    }
    for (let z = 0; z <= maximum; z++) {
      const dim = 2 ** z;
      for (let x = 0; x < dim; x++) {
        const row = Array.from({ length: dim }, (_, y) => {
          const tile = reference(template.replace('{z}', z).replace('{x}', x).replace('{y}', y), manifestPath);
          return lstat(join(temporary, tile)).then((stats) => {
            if (!stats.isFile()) throw new Error(`Tile is not a file: ${tile}`);
          });
        });
        await Promise.all(row);
      }
    }
  }
  const expected = gdsHash ?? manifest.gds_sha256;
  if (manifest.download_gds_url && (!/^[a-f0-9]{64}$/i.test(expected ?? '') || await hash(join(temporary, reference(manifest.download_gds_url, manifestPath))) !== expected.toLowerCase())) {
    throw new Error(`GDS SHA-256 mismatch: ${manifestPath}`);
  }
}

async function checksums(root, directory = root) {
  const rows = [];
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) rows.push(...await checksums(root, path));
    else rows.push(`${await hash(path)}  ${relative(root, path)}`);
  }
  return rows;
}

try {
  const statePath = await pick('state.json', 'live_state.json');
  const historyPath = await pick('history.json', 'artifacts/history.json');
  if (!statePath || !historyPath) throw new Error('The snapshot must contain state.json and history.json');
  const state = await json(statePath);
  const history = await json(historyPath);
  const snapshot = { ...state, mode: 'standby' };
  if (state.schema !== schema || !Array.isArray(history)) throw new Error('Snapshot does not conform to rusteda.live.v1');
  const results = [state.d0_baseline, state.champion, ...(state.archive_layout ? [state.archive_layout] : []), ...history].filter(Boolean);
  if (!results.length) throw new Error('Snapshot contains no evaluated evidence');
  const sourceChecksums = await pick('SHA256SUMS.txt');
  if (sourceChecksums) {
    for (const row of (await readFile(sourceChecksums, 'utf8')).split('\n').filter(Boolean)) {
      const match = /^([a-f0-9]{64}) [ *]([-a-zA-Z0-9_./]+)$/.exec(row);
      if (!match || isAbsolute(match[2]) || match[2].split('/').includes('..')) throw new Error('Invalid source checksum entry');
      if (await hash(join(source, match[2])) !== match[1]) throw new Error(`Snapshot SHA-256 mismatch: ${match[2]}`);
    }
  }
  await mkdir(temporary);
  if (await exists(join(source, 'artifacts'))) await copyArtifacts(join(source, 'artifacts'), join(temporary, 'artifacts'));
  for (const item of results) if (item.layout_manifest_url) await checkManifest(item.layout_manifest_url, item.gds_sha256);
  await Promise.all([
    writeFile(join(temporary, 'state.json'), JSON.stringify(snapshot, null, 2) + '\n'),
    writeFile(join(temporary, 'history.json'), JSON.stringify(history, null, 2) + '\n'),
  ]);
  const publishedEvents = await pick('events.jsonl');
  if (publishedEvents) {
    const contents = await readFile(publishedEvents, 'utf8');
    for (const line of contents.split('\n').filter(Boolean)) {
      const event = JSON.parse(line);
      if (event.schema !== schema || !validEvents.has(event.type)) throw new Error('Invalid telemetry archive event');
    }
    await copyFile(publishedEvents, join(temporary, 'events.jsonl'));
  }
  const hashes = await checksums(temporary);
  await writeFile(join(temporary, 'SHA256SUMS.txt'), hashes.join('\n') + '\n');
  if (await exists(target)) await rename(target, previous);
  try {
    await rename(temporary, target);
  } catch (error) {
    if (await exists(previous)) await rename(previous, target);
    throw error;
  }
  await writeFile(index, JSON.stringify({ available: true, events: !!publishedEvents }) + '\n');
  await rm(previous, { recursive: true, force: true });
  process.stdout.write(`Imported ${hashes.length} files from ${basename(source)}\n`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
