import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const archiveIndex = JSON.parse(readFileSync(new URL('../src/lib/archive-index.json', import.meta.url), 'utf8')) as { available: boolean; events: boolean };
const external = !!process.env.PLAYWRIGHT_SITE_URL;
const relay = 'http://127.0.0.1:4318';
const contract = 'rusteda.live.v1';
const headers = { 'access-control-allow-origin': '*' };
const baseline = {
  schema: contract,
  mode: 'standby',
  pipeline_stages: [],
  agent_seats: [],
};

test('renders the public page and exercises tools and benchmark controls', async ({ page }, testInfo) => {
  if (!external) {
    await page.route(`${relay}/state`, (route) => route.fulfill({ json: baseline, headers }));
    await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ json: [], headers }));
    await page.route(`${relay}/stream`, (route) => route.fulfill({ contentType: 'text/event-stream', headers, body: ': standby\n\n' }));
  }
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.goto('');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Live Forge');
  await expect(page.locator('.hero').getByRole('heading', { level: 2 })).toHaveText(/Faster chip design/);
  await expect(page.locator('.cockpit .pane')).toHaveCount(4);
  if (archiveIndex.available) await expect(page.locator('.layout-viewport')).toHaveAttribute('data-loaded', 'true');
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath('page.png') });
  const heroImage = page.locator('.hero-die img');
  await heroImage.scrollIntoViewIfNeeded();
  await expect.poll(() => heroImage.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole('link', { name: 'Explore Live Forge' }).click();
  await expect(page.locator('#live-forge')).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('cockpit.png') });
  const clippedStage = await page.locator('.stage strong').evaluateAll((names) => names.some((name) => name.scrollWidth > name.clientWidth));
  expect(clippedStage).toBe(false);
  if (archiveIndex.available) await expect(page.locator('.layout-viewport')).toHaveAttribute('data-loaded', 'true');
  await page.locator('.layout-pane').evaluate((pane) => pane.scrollIntoView({ block: 'end' }));
  await page.screenshot({ path: testInfo.outputPath('lower-cockpit.png') });
  await page.screenshot({ path: testInfo.outputPath('full.png'), fullPage: true });
  await page.getByRole('button', { name: 'Pareto frontier' }).click();
  await expect(page.getByRole('button', { name: 'Pareto frontier' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Diff', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Diff', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Following' }).click();
  await expect(page.getByRole('button', { name: 'Scroll paused' })).toBeVisible();
  await page.getByRole('link', { name: 'Modules', exact: true }).click();
  await page.getByRole('button', { name: 'RustRCX', exact: true }).click();
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await expect(page.getByRole('button', { name: '3D', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'RustLayout', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Layout comparison' })).toBeVisible();
  await page.getByRole('slider', { name: 'Layout comparison' }).fill('75');
  await expect(page.locator('.compare-dies')).toHaveAttribute('style', /75%/);
  await page.getByRole('link', { name: 'Benchmarks', exact: true }).click();
  await page.getByRole('button', { name: 'SHA-256', exact: true }).click();
  await page.getByText('Measurement receipt').click();
  await expect(page.getByText('Receipt SHA-256', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'GF180MCU D', exact: true }).click();
  await expect(page.getByText('No paired receipt has been published for this combination.')).toBeVisible();
  const slider = page.getByRole('slider', { name: 'Share of reference loop spent in RTL to GDS' });
  await slider.fill('100');
  await expect(page.locator('.calc-multiplier strong')).toHaveText('7.95×');
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', testInfo.project.use.viewport?.width);
  if (external && await page.getByRole('button', { name: 'Zoom in' }).isEnabled()) {
    await expect(page.locator('.layout-viewport')).toHaveAttribute('data-loaded', 'true');
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(page.locator('.layout-viewport')).toHaveAttribute('data-zoom', '1.414');
    const layer = page.locator('.layout-layers input').first();
    if (await layer.count()) {
      await layer.uncheck();
      await expect(layer).not.toBeChecked();
    }
    const xor = page.getByRole('button', { name: 'XOR vs D0' });
    if (await xor.isEnabled()) {
      await xor.click();
      await expect(xor).toHaveAttribute('aria-pressed', 'true');
    }
  }
  expect(errors).toEqual([]);
});

test('shows the live terminal and loaded layout on the first viewport', async ({ page }, testInfo) => {
  const fixtureLines = 48;
  if (!external) {
    const events = [
      { channel: 'thought', text: 'Inspecting the candidate RTL' },
      { channel: 'thought', text: 'Running a workspace command' },
      { channel: 'diff', text: 'Writing candidate design changes' },
      { channel: 'gate', text: 'PREFLIGHT-006 · controlled preflight passed' },
    ];
    const denseLog = Array.from({ length: fixtureLines }, (_, index) => JSON.stringify({
      schema: contract,
      type: 'terminal_line',
      ts: new Date(Date.UTC(2026, 10, 30, 13, 10, index)).toISOString(),
      level: 'info',
      ...events[index % events.length],
    })).join('\n');
    await page.route('**/archive/events.jsonl', (route) => route.fulfill({
      contentType: 'application/x-ndjson', body: denseLog + '\n',
    }));
    await page.route(`${relay}/state`, (route) => route.fulfill({ json: baseline, headers }));
    await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ json: [], headers }));
    await page.route(`${relay}/stream`, (route) => route.fulfill({ contentType: 'text/event-stream', headers, body: ': standby\n\n' }));
  }
  await page.goto('');
  await expect(page.locator('#main > section').first()).toHaveAttribute('id', 'live-forge');
  await expect(page.locator('.cockpit-grid > .pane .pane-header h3')).toHaveText([
    'Pi Agent', 'RustLayout', 'Agent Forge', 'Silicon metrics',
  ]);
  const log = page.getByRole('log');
  if (!external) await expect(log.locator('.log-line')).toHaveCount(fixtureLines);
  await expect(log.locator('.log-line, .terminal-activity').last()).toBeInViewport();
  await expect(page.locator('.layout-viewport')).toHaveAttribute('data-loaded', 'true');
  await expect(page.locator('.hero-die img')).toHaveAttribute('loading', 'lazy');
  await expect(page.locator('.hero-die img')).toHaveAttribute('fetchpriority', 'low');
  await page.evaluate(() => document.fonts.ready);

  const firstFold = await page.evaluate(() => {
    const bounds = (selector: string) => {
      const { top, left, right, bottom, height } = document.querySelector(selector)!.getBoundingClientRect();
      return { top, left, right, bottom, height };
    };
    return {
      scrollY, height: innerHeight, width: innerWidth,
      terminal: bounds('.terminal-pane'), log: bounds('.terminal-log'),
      layout: bounds('.layout-pane'), canvas: bounds('.layout-viewport canvas'),
      flow: bounds('.forge-pane'),
    };
  });
  expect(firstFold.scrollY).toBe(0);
  if (!external) {
    const hasIndependentScroll = await log.evaluate((node) => node.scrollHeight > node.clientHeight && node.scrollTop > 0);
    expect(hasIndependentScroll).toBe(true);
  }
  if (testInfo.project.name === 'mobile') expect(firstFold.log.height).toBe(106);
  for (const box of [firstFold.terminal, firstFold.layout]) {
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(firstFold.width);
    expect(box.bottom).toBeLessThanOrEqual(firstFold.height);
  }
  expect(firstFold.log.height).toBeGreaterThanOrEqual(100);
  expect(firstFold.canvas.height).toBeGreaterThanOrEqual(200);
  expect(firstFold.flow.top).toBeGreaterThanOrEqual(Math.max(firstFold.terminal.bottom, firstFold.layout.bottom));
  if (testInfo.project.name === 'desktop') {
    expect(firstFold.layout.top).toBe(firstFold.terminal.top);
    expect(firstFold.layout.left).toBeGreaterThanOrEqual(firstFold.terminal.right);
  } else {
    expect(firstFold.layout.top).toBeGreaterThanOrEqual(firstFold.terminal.bottom);
  }
  await page.screenshot({ path: testInfo.outputPath('first-fold.png') });
});

test('shows snapshot activity while the LIVE terminal has no event rows', async ({ page }) => {
  test.skip(external, 'The quiet LIVE snapshot is local to Playwright');
  const live = {
    schema: contract,
    mode: 'live',
    run_id: 'ui-quiet-terminal',
    heartbeat_utc: new Date().toISOString(),
    iteration: 18,
    agent_seats: [{ id: 'planner', role: 'Microarchitecture', state: 'thinking' }],
    pipeline_stages: [{ id: 'signoff', status: 'running', candidate_id: 'C0018' }],
  };
  await page.route(`${relay}/state`, (route) => route.fulfill({ json: live, headers }));
  await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ json: [], headers }));
  await page.route(`${relay}/stream`, (route) => route.fulfill({ contentType: 'text/event-stream', headers, body: ': quiet\n\n' }));

  await page.goto('');
  await expect(page.locator('#nav-status')).toHaveText('LIVE · Iter #18');
  const log = page.getByRole('log');
  await expect(log.locator('.terminal-activity')).toHaveText('Status C0018 · Signoff running');
  await expect(log.locator('.terminal-activity')).toBeInViewport();
  await expect(log.locator('.log-line')).toHaveCount(0);
  expect(await page.evaluate(() => scrollY)).toBe(0);

  await page.getByRole('button', { name: 'Diff', exact: true }).click();
  await expect(log).toHaveText(/No events in this channel/);
  await expect(log.locator('.terminal-activity')).toHaveCount(0);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(log.locator('.terminal-activity')).toHaveText('Status C0018 · Signoff running');

  live.pipeline_stages = [];
  await page.reload();
  await expect(log.locator('.terminal-activity')).toHaveText('Status Microarchitecture · thinking');
  await expect(log.locator('.log-line')).toHaveCount(0);
});

test('renders a read-only Pi session from the sanitized event stream', async ({ page }) => {
  test.skip(external, 'The Pi display fixture is local to Playwright');
  const stamp = new Date().toISOString();
  const runId = 'ui-pi-session';
  const state = {
    ...baseline,
    mode: 'live',
    run_id: runId,
    heartbeat_utc: stamp,
    iteration: 21,
    model_display_name: 'Qwen3.8 Flash Next · Strata IQ3_S',
    context_tokens: 101242,
    handoff_limit_tokens: 128000,
    handoff_count: 17,
    agent_seats: [{ id: 'agent', role: 'Microarchitecture', state: 'thinking', tokens_per_sec: 278.14 }],
  };
  const lines = [
    { channel: 'thought', level: 'info', text: 'C0021 · evaluating design options from C0008' },
    { channel: 'thought', level: 'info', text: 'Inspecting the candidate RTL' },
    { channel: 'diff', level: 'info', text: 'Editing the candidate design' },
    { channel: 'diff', level: 'info', text: 'Writing candidate design changes' },
    { channel: 'thought', level: 'info', text: 'Running a workspace command' },
    { channel: 'thought', level: 'info', text: 'Running a workspace command preview' },
    { channel: 'diff', level: 'info', text: 'Running a workspace command' },
    { channel: 'eda', level: 'info', text: 'C0021 · RUSTSYS · running' },
    { channel: 'gate', level: 'warn', text: 'C0021 · SIGNOFF · fail' },
  ];
  await page.route(`${relay}/state`, (route) => route.fulfill({ json: state, headers }));
  await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ json: [], headers }));
  await page.route(`${relay}/stream`, (route) => route.fulfill({
    contentType: 'text/event-stream',
    headers,
    body: 'retry: 90000\n\n' + lines.map((line) => relayEvent('terminal_line', runId, stamp, line)).join(''),
  }));

  await page.goto('');
  const terminal = page.getByRole('region', { name: 'Pi Agent' });
  await expect(terminal.getByRole('heading', { name: 'Pi Agent' })).toBeVisible();
  await expect(terminal.locator('.pi-prompt')).toContainText('Read-only');
  await expect(terminal.locator('input, textarea, form, [contenteditable], [role="textbox"]')).toHaveCount(0);
  const log = terminal.getByRole('log');
  await expect(log.locator('.pi-line-text')).toHaveText(lines.map(({ text }) => text));
  await expect(log.locator('.log-line').first().locator('time')).toHaveAttribute('datetime', stamp);
  await expect(log.locator('.pi-tool')).toHaveText(['read', 'edit', 'write', 'bash']);
  await expect(log.locator('.log-line[data-channel="gate"]')).toHaveAttribute('data-framed', 'true');
  await expect(log.locator('.log-line[data-channel="gate"]')).toHaveAttribute('data-level', 'warn');

  const footer = terminal.locator('.pi-terminal-footer');
  for (const value of [runId, state.model_display_name, '101,242 / 128,000', '278.1 tok/s', '17 handoffs']) {
    await expect(footer).toContainText(value);
  }
  await expect(footer.getByRole('progressbar', { name: 'Context before handoff' })).toHaveAttribute('value', '101242');

  await terminal.getByRole('button', { name: 'Gate', exact: true }).click();
  await expect(log.locator('.log-line')).toHaveCount(1);
  await expect(log).toContainText('C0021 · SIGNOFF · fail');
  await terminal.getByRole('button', { name: 'Following' }).click();
  await expect(terminal.getByRole('button', { name: 'Scroll paused' })).toBeVisible();
  await terminal.getByRole('button', { name: 'All', exact: true }).click();
  await expect(log.locator('.log-line')).toHaveCount(lines.length);
});

test('expands one sanitized Pi tool row as its real result arrives', async ({ page, request, baseURL }, testInfo) => {
  test.skip(external || !baseURL || !archiveIndex.available, 'The structured tool lifecycle fixture uses the local archive');
  const archive = new URL('archive/', baseURL);
  const archived = await (await request.get(new URL('state.json', archive).href)).json();
  const baselineRecord = {
    ...archived.d0_baseline,
    layout_manifest_url: new URL(archived.d0_baseline.layout_manifest_url.replace(/^\//, ''), archive).href,
  };
  const runId = 'ui-structured-tool';
  const stamp = new Date();
  const ts = (offset: number) => new Date(stamp.getTime() + offset).toISOString();
  const state = { ...baseline, mode: 'live', run_id: runId, heartbeat_utc: ts(0), iteration: 21, d0_baseline: baselineRecord, champion: baselineRecord };
  const toolStart = {
    id: 'a1'.repeat(16), tool: 'bash', command: 'ibex-screen', redacted: false, status: 'running',
  };
  const send = (offset: number, entry: object) => relayEvent('terminal_line', runId, ts(offset), entry);
  const initial = [
    send(0, { channel: 'thought', text: 'Bash tool started', tool_activity: toolStart }),
    send(0, { channel: 'thought', text: 'Running a workspace command' }),
    send(0, { channel: 'thought', text: 'Inspecting the candidate RTL' }),
    send(0, { channel: 'diff', text: 'Editing the candidate design' }),
    send(0, { channel: 'diff', text: 'Writing candidate design changes' }),
    send(5, { channel: 'eda', text: 'C0021 · RUSTSYS · running' }),
  ];
  const later = [
    send(20, { channel: 'thought', text: 'Bash tool completed', tool_activity: {
      ...toolStart, status: 'completed', output_lines: 0, output_bytes: 512, exit_code: 0,
      output_text: 'PRIVATE_FIXTURE_STDOUT',
    } }),
    send(0, { channel: 'thought', text: 'Bash tool started', tool_activity: toolStart }),
    send(21, { channel: 'diff', text: 'Write tool failed', tool_activity: {
      id: 'b2'.repeat(16), tool: 'write', command: 'Tool details redacted', redacted: true, status: 'failed',
    } }),
    send(22, { channel: 'thought', text: 'Legacy action summary', tool_activity: {
      ...toolStart, id: 'not-an-activity-id', command: 'PRIVATE_FIXTURE_INVALID_ID',
    } }),
    send(23, { channel: 'thought', text: 'Invalid metadata summary', tool_activity: {
      ...toolStart, id: 'c3'.repeat(16), command: 'PRIVATE_FIXTURE_INVALID_COUNTS', output_bytes: -1,
    } }),
  ];
  let deliverLater = () => {};
  const waitForLater = new Promise<void>((resolve) => { deliverLater = resolve; });
  let connections = 0;
  await page.route(`${relay}/state`, (route) => route.fulfill({ json: state, headers }));
  await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ json: [], headers }));
  await page.route(`${relay}/stream`, async (route) => {
    connections++;
    if (connections === 1) {
      await route.fulfill({ contentType: 'text/event-stream', headers, body: 'retry: 80\n\n' + initial.join('') });
      return;
    }
    await waitForLater;
    await route.fulfill({ contentType: 'text/event-stream', headers, body: 'retry: 90000\n\n' + later.join('') });
  });

  const terminal = page.getByRole('region', { name: 'Pi Agent' });
  const log = terminal.getByRole('log');
  const bashRow = log.locator('.log-line').filter({ hasText: 'ibex-screen' });
  const bashBlock = bashRow.locator('details');
  try {
    await page.goto('');
    await expect(page.locator('.layout-viewport')).toHaveAttribute('data-loaded', 'true');
    await expect(log.locator('.log-line')).toHaveCount(2);
    await expect(bashBlock.locator('.pi-tool-status')).toHaveText('running');
    await bashBlock.locator('summary').click();
    await expect(bashBlock).toHaveAttribute('open', '');
    await expect(bashBlock).not.toContainText('Output lines');
  } finally {
    deliverLater();
  }

  await expect(log.locator('.log-line')).toHaveCount(5);
  await expect(bashBlock).toHaveAttribute('open', '');
  await expect(bashBlock.locator('.pi-tool-status')).toHaveText('completed');
  await expect(log.locator('.log-line').first()).toContainText('ibex-screen');
  await expect(bashRow.locator('time')).toHaveAttribute('datetime', ts(0));
  await expect(bashBlock.locator('.pi-tool-result')).toBeVisible();
  for (const summary of ['Output lines 0', 'Output bytes 512', 'Exit code 0']) {
    await expect(bashBlock).toContainText(summary);
  }
  await expect(log.locator('details')).toHaveCount(2);
  const redacted = log.locator('details[data-redacted="true"]');
  await expect(redacted.locator('.pi-tool-command')).toHaveText('Tool details redacted');
  await expect(redacted.locator('.pi-tool-status')).toHaveText('failed');
  await expect(log).not.toContainText('PRIVATE_FIXTURE');
  await expect(log).not.toContainText('Running a workspace command');
  await expect(log).toContainText('Legacy action summary');
  await expect(log).toContainText('Invalid metadata summary');
  await expect(terminal.locator('input, textarea, form, [contenteditable], [role="textbox"]')).toHaveCount(0);

  const firstFold = await page.evaluate(() => ({
    scrollY, height: innerHeight, layoutBottom: document.querySelector('.layout-pane')!.getBoundingClientRect().bottom,
  }));
  expect(firstFold.scrollY).toBe(0);
  expect(firstFold.layoutBottom).toBeLessThanOrEqual(firstFold.height);

  await log.evaluate((node) => { node.scrollTop = 0; });
  await page.screenshot({ path: testInfo.outputPath('structured-tool-fixture.png') });
  await bashBlock.locator('summary').press('Enter');
  await expect(bashBlock).not.toHaveAttribute('open', '');
  await terminal.getByRole('button', { name: 'Diff', exact: true }).click();
  await expect(log.locator('.log-line')).toHaveCount(1);
  await expect(log).toContainText('Tool details redacted');
});

test('hydrates interactive controls before accepting cold-navigation clicks', async ({ page }) => {
  let releaseModules: () => void = () => {};
  const chunks = new Promise<void>((resolve) => { releaseModules = resolve; });
  await page.route(/\/_astro\/(?:Modules|Explorer)\.[^/]+\.js$/, async (route) => {
    await chunks;
    await route.continue();
  });
  if (!external) {
    await page.route(`${relay}/state`, (route) => route.fulfill({ json: baseline, headers }));
    await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ json: [], headers }));
    await page.route(`${relay}/stream`, (route) => route.fulfill({ contentType: 'text/event-stream', headers, body: ': standby\n\n' }));
  }
  const rustrcx = page.getByRole('button', { name: 'RustRCX', exact: true });
  const design = page.getByRole('button', { name: 'SHA-256', exact: true });
  const slider = page.getByRole('slider', { name: 'Share of reference loop spent in RTL to GDS' });
  try {
    await page.goto('', { waitUntil: 'commit' });
    await page.getByRole('link', { name: 'Modules', exact: true }).click();
    await expect(rustrcx).toBeDisabled();
    await expect(design).toBeDisabled();
    await expect(slider).toBeDisabled();
  } finally {
    releaseModules();
  }
  await rustrcx.click();
  await expect(rustrcx).toHaveAttribute('aria-pressed', 'true');
  const mode = page.getByRole('button', { name: '3D', exact: true });
  await mode.click();
  await expect(mode).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('link', { name: 'Benchmarks', exact: true }).click();
  await design.click();
  await expect(design).toHaveAttribute('aria-pressed', 'true');
  await slider.fill('100');
  await expect(page.locator('.calc-range output')).toHaveText('100%');
});

test('renders a socket-free QA fixture and exercises GDS interactions', async ({ page, request }) => {
  test.skip(external, 'Fixture routes are local to Playwright');
  const path = 'artifacts/qa/layout_manifest.json';
  const addr = `${relay}/${path}`;
  const base = test.info().project.use.baseURL;
  const url = new URL('media/ibex-ihp-rusteda.webp', base).href;
  const referenceUrl = new URL('media/ibex-ihp-librelane.webp', base).href;
  const rusteda = await request.get(url);
  const reference = await request.get(referenceUrl);
  await page.route(`${relay}/state`, (route) => route.fulfill({
    headers, json: { ...baseline, run_id: 'ui-test-only', d0_baseline: { layout_manifest_url: path } },
  }));
  await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ headers, json: [] }));
  await page.route(`${relay}/stream`, (route) => route.fulfill({ contentType: 'text/event-stream', headers, body: ': qa only\n\n' }));
  await page.route(addr, (route) => route.fulfill({
    headers, json: {
      die_bbox_um: [0, 0, 100, 90],
      layers: [{ name: 'QA layer', color: '#f08a4b', url: 'layer.webp' }],
      preview_4k_webp: 'base.webp',
      xor_vs_d0_webp: 'test-overlay.webp',
      critical_path_overlay: [[10, 10], [25, 45], [95, 89]],
    },
  }));
  await page.route(`${relay}/artifacts/qa/{base,layer,test-overlay}.webp`, async (route) => route.fulfill({
    response: route.request().url().endsWith('/test-overlay.webp') ? reference : rusteda,
    headers: { ...headers, 'content-type': 'image/webp' },
  }));
  await page.goto('');
  await expect(page.locator('[data-livemode]')).toHaveText('ARCHIVE REPLAY');
  const viewport = page.locator('.layout-viewport');
  await expect(viewport).toHaveAttribute('data-loaded', 'true');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(viewport).toHaveAttribute('data-zoom', '1.414');
  await page.getByRole('checkbox', { name: 'QA layer' }).uncheck();
  await expect(page.getByRole('checkbox', { name: 'QA layer' })).not.toBeChecked();
  const xor = page.getByRole('button', { name: 'XOR vs D0' });
  await xor.click();
  await expect(xor).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Critical path' }).click();
  await expect(page.getByRole('button', { name: 'Critical path' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Reset layout zoom' }).click();
  await expect(viewport).toHaveAttribute('data-zoom', '1.000');
});

test('receives local SSE fixture updates and clears the live indicator when the heartbeat expires', async ({ page }) => {
  test.skip(external, 'Fixture routes are local to Playwright');
  await page.clock.install();
  const stamp = await page.evaluate(() => new Date().toISOString());
  const state = { ...baseline, mode: 'live', run_id: 'ui-test-only', heartbeat_utc: stamp, iteration: 2, d0_baseline: { fom: 1 } };
  const result = { candidate_id: 'QA2', iter: 2, parent_id: 'D0', status: 'qualified', fom: 1.01 };
  const event = (type: string, fields: object) => `event: ${type}\ndata: ${JSON.stringify({ schema: contract, type, ...fields })}\n\n`;
  await page.route(`${relay}/state`, (route) => route.fulfill({ headers, json: state }));
  await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ headers, json: [] }));
  await page.route(`${relay}/stream`, (route) => route.fulfill({
    headers, contentType: 'text/event-stream',
    body: 'retry: 90000\n\n' +
      event('terminal_line', { text: 'Isolated interface QA event', channel: 'eda', ts: stamp }) +
      event('stage_pulse', { stage: { id: 'rustsys', status: 'running', candidate_id: 'QA2' } }) +
      event('candidate_result', { candidate: result }) +
      event('champion_promoted', { candidate: result }),
  }));
  await page.goto('');
  await expect(page.locator('#nav-status')).toHaveText('LIVE · Iter #2 · 1.01×');
  await expect(page.locator('.stage[data-stage="running"]')).toContainText('RustSys');
  await expect(page.getByRole('log')).toContainText('Isolated interface QA event');
  await expect(page.getByRole('button', { name: 'QA2', exact: true })).toBeVisible();
  await expect(page.locator('.chart-layer .uplot')).toBeVisible();
  await page.clock.fastForward(61_000);
  await expect(page.locator('#nav-status')).toHaveText('ARCHIVE REPLAY');
});

function relayEvent(type: string, runId: string, stamp: string, fields: object) {
  return `event: ${type}\ndata: ${JSON.stringify({ schema: contract, type, run_id: runId, ts: stamp, ...fields })}\n\n`;
}

test('run isolation excludes prior-run SSE from the current cockpit', async ({ page }) => {
  test.skip(external, 'Fixture routes are local to Playwright');
  const stamp = new Date().toISOString();
  const currentRun = 'ui-test-current-run';
  const priorRun = 'ui-test-prior-run';
  const champion = { candidate_id: 'CURRENT', iter: 3, parent_id: 'D0', status: 'qualified', fom: 1.02 };
  const prior = { candidate_id: 'PRIOR', iter: 7, parent_id: 'D0', status: 'qualified', fom: 1.25 };
  const state = {
    ...baseline, mode: 'live', run_id: currentRun, heartbeat_utc: stamp, iteration: 3, d0_baseline: { fom: 1 }, champion,
    pipeline_stages: [{ id: 'rustsys', status: 'running', candidate_id: champion.candidate_id }],
  };
  await page.route(`${relay}/state`, (route) => route.fulfill({ headers, json: state }));
  await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ headers, json: [champion] }));
  await page.route(`${relay}/stream`, (route) => route.fulfill({
    headers, contentType: 'text/event-stream',
    body: 'retry: 90000\n\n' +
      relayEvent('terminal_line', priorRun, stamp, { text: 'Prior-run QA line', channel: 'eda', level: 'info' }) +
      relayEvent('stage_pulse', priorRun, stamp, { stage: { id: 'rustsys', status: 'fail', candidate_id: prior.candidate_id } }) +
      relayEvent('candidate_result', priorRun, stamp, { candidate: prior }) +
      relayEvent('champion_promoted', priorRun, stamp, { candidate: prior }) +
      relayEvent('terminal_line', currentRun, stamp, { text: 'Current-run QA marker', channel: 'eda', level: 'info' }),
  }));
  await page.goto('');
  await expect(page.getByRole('log')).toContainText('Current-run QA marker');
  await expect(page.getByRole('log')).not.toContainText('Prior-run QA line');
  await expect(page.getByRole('button', { name: 'CURRENT', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'PRIOR', exact: true })).toHaveCount(0);
  await expect(page.locator('.stage[data-stage="running"]')).toHaveText(/RustSys.*CURRENT/);
  await expect(page.locator('.stats-pane .pane-meta')).toHaveText('CURRENT vs D0');
  await expect(page.locator('#nav-status')).toHaveText('LIVE · Iter #3 · 1.02×');
});

test('heartbeat freshness survives same-run SSE with an expired timestamp', async ({ page }) => {
  test.skip(external, 'Fixture routes are local to Playwright');
  const now = new Date();
  await page.clock.install({ time: now });
  const stamp = now.toISOString();
  const expired = new Date(now.getTime() - 120_000).toISOString();
  const runId = 'ui-test-heartbeat';
  const state = { ...baseline, mode: 'live', run_id: runId, heartbeat_utc: stamp, iteration: 8 };
  await page.route(`${relay}/state`, (route) => route.fulfill({ headers, json: state }));
  await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ headers, json: [] }));
  await page.route(`${relay}/stream`, (route) => route.fulfill({
    headers, contentType: 'text/event-stream',
    body: 'retry: 90000\n\n' +
      relayEvent('heartbeat', runId, expired, { mode: 'live', iteration: 1, heartbeat_utc: expired }) +
      relayEvent('terminal_line', runId, stamp, { text: 'After-heartbeat QA marker', channel: 'eda', level: 'info' }),
  }));
  await page.goto('');
  await expect(page.getByRole('log')).toContainText('After-heartbeat QA marker');
  await page.clock.runFor(1_100);
  await expect(page.locator('#nav-status')).toHaveText('LIVE · Iter #8');
});

test('renders the bundled archive and verifies both D0 downloads', async ({ page, request, baseURL }, testInfo) => {
  test.skip(!archiveIndex.available || !baseURL, 'No D0 archive is bundled');
  if (!external) {
    await page.route(`${relay}/state`, (route) => route.fulfill({ json: baseline, headers }));
    await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ json: [], headers }));
    await page.route(`${relay}/stream`, (route) => route.fulfill({ contentType: 'text/event-stream', headers, body: ': standby\n\n' }));
  }
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.goto('');
  if (external) {
    await expect(page.locator('[data-livemode]')).not.toHaveText('STANDBY');
    test.skip((await page.locator('#nav-status').textContent())?.startsWith('LIVE'), 'Public live feed currently drives the viewport');
  }
  await expect(page.locator('#nav-status')).toHaveText('ARCHIVE REPLAY');
  const snapshot = await (await request.get(new URL('archive/state.json', baseURL).href)).json();
  const archived = snapshot.archive_layout ?? snapshot.d0_baseline;
  const manifestURL = new URL(archived.layout_manifest_url.replace(/^\//, ''), new URL('archive/', baseURL)).href;
  const manifest = await (await request.get(manifestURL)).json();
  const sums = await (await request.get(new URL('archive/SHA256SUMS.txt', baseURL).href)).text();
  if (snapshot.archive_layout) {
    await expect(page.locator('.layout-pane .pane-meta')).toHaveText('D0 · UNQUALIFIED');
    await expect(page.locator('.metrics-grid .metric').first().locator('strong')).toHaveText('—');
  } else {
    await page.getByRole('button', { name: 'D0', exact: true }).click();
    await expect(page.locator('.layout-pane .pane-meta')).toHaveText('D0');
    await expect(page.locator('.stats-pane .pane-meta')).toHaveText('D0 vs D0');
    expect(snapshot.d0_baseline.fom).toBe(1);
    expect(Object.values(snapshot.d0_baseline.gates)).not.toContain(false);
    expect(snapshot.d0_baseline.gds_sha256).toBe(manifest.gds_sha256);
    for (const [label, field, precision, unit] of [
      ['FoM', 'fom', 4, '×'], ['IPC', 'ipc', 3, ''], ['Throughput', 'ips_mips', 2, 'MIPS'], ['SS Fmax', 'fmax_ss_mhz', 2, 'MHz'],
      ['Die area', 'die_area_um2', 0, 'µm²'], ['Transistors', 'transistor_count', 0, ''],
      ['VCD power', 'power_mw', 3, 'mW'], ['EPI', 'epi_pj', 3, 'pJ/inst'],
    ] as const) {
      const value = snapshot.d0_baseline[field];
      expect(Number.isFinite(value)).toBe(true);
      const formatted = new Intl.NumberFormat('en-US', { maximumFractionDigits: precision }).format(value);
      const card = page.locator('.metrics-grid .metric').filter({ has: page.getByText(label, { exact: true }) });
      await expect(card.locator('strong')).toHaveText([formatted, unit].filter(Boolean).join(' '));
    }
    await expect(page.locator('.chart-layer .uplot')).toBeVisible();
  }
  const viewport = page.locator('.layout-viewport');
  await expect(viewport).toHaveAttribute('data-loaded', 'true');
  const roundTrip = async () => viewport.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const baseImage = await roundTrip();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(viewport).toHaveAttribute('data-zoom', '2.000');
  const layer = page.getByRole('checkbox', { name: 'Polysilicon' });
  await layer.uncheck();
  await expect(layer).not.toBeChecked();
  await expect.poll(roundTrip).not.toBe(baseImage);
  const xor = page.getByRole('button', { name: 'XOR vs D0' });
  await xor.click();
  await expect(xor).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.layout-footer')).toContainText('IoU 1');
  await page.locator('.layout-pane').evaluate((pane) => pane.scrollIntoView({ block: 'end' }));
  await page.screenshot({ path: testInfo.outputPath('xor.png') });
  if (manifest.critical_path_overlay?.length) {
    const pathView = page.getByRole('button', { name: 'Critical path' });
    await pathView.click();
    await expect(pathView).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Reset layout zoom' }).click();
    await layer.check();
    await expect.poll(roundTrip).not.toBe(baseImage);
    await page.screenshot({ path: testInfo.outputPath('critical-path.png') });
  }
  for (const extension of ['gds', 'rlay'] as const) {
    const href = await page.getByRole('link', { name: `.${extension}`, exact: true }).getAttribute('href');
    const url = new URL(href!, baseURL);
    const path = url.pathname.split('/archive/')[1];
    const digest = sums.split('\n').find((row) => row.endsWith(`  ${path}`))?.split(' ')[0];
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    const response = await request.get(url.href);
    expect(response.ok()).toBe(true);
    expect(createHash('sha256').update(await response.body()).digest('hex')).toBe(digest);
    if (extension === 'gds') expect(digest).toBe(manifest.gds_sha256);
  }
  if (archiveIndex.events) {
    await page.getByRole('button', { name: 'Play archive events' }).click();
    await expect(page.getByRole('button', { name: 'Pause archive playback' })).toBeVisible();
    await expect(page.getByRole('log')).toContainText('D0');
  }
  expect(errors).toEqual([]);
});

test('selects the qualified carry-prefix candidate and renders its measured XOR', async ({ page, request, baseURL }, testInfo) => {
  test.skip(!archiveIndex.available || !baseURL, 'No design archive is bundled');
  if (!external) {
    await page.route(`${relay}/state`, (route) => route.fulfill({ json: baseline, headers }));
    await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ json: [], headers }));
    await page.route(`${relay}/stream`, (route) => route.fulfill({ contentType: 'text/event-stream', headers, body: ': standby\n\n' }));
  }

  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.goto('');
  if (external) {
    await expect(page.locator('[data-livemode]')).not.toHaveText('STANDBY');
    test.skip((await page.locator('#nav-status').textContent())?.startsWith('LIVE'), 'Public live feed currently drives the viewport');
  }
  await expect(page.locator('#nav-status')).toHaveText('ARCHIVE REPLAY');

  const archive = new URL('archive/', baseURL);
  const history = await (await request.get(new URL('history.json', archive).href)).json();
  const candidate = history.find((record: { candidate_id: string }) => record.candidate_id === 'PREFLIGHT-006');
  expect(candidate).toMatchObject({ candidate_id: 'PREFLIGHT-006', parent_id: 'D0', status: 'qualified' });
  const manifestURL = new URL(candidate.layout_manifest_url.replace(/^\//, ''), archive);
  const manifest = await (await request.get(manifestURL.href)).json();
  const sums = await (await request.get(new URL('SHA256SUMS.txt', archive).href)).text();
  const tile = manifest.tile_pyramid.url_template.replace('{z}', '0').replace('{x}', '0').replace('{y}', '0');
  const tileURL = new URL(tile, manifestURL);
  const xorURL = new URL(manifest.xor_vs_d0_webp, manifestURL);
  expect(manifest.candidate_id).toBe(candidate.candidate_id);
  expect(manifest.gds_sha256).toBe(candidate.gds_sha256);
  expect(manifest.xor_stats.a_only_px).toBeGreaterThan(0);
  expect(manifest.xor_stats.b_only_px).toBeGreaterThan(0);
  expect(manifest.xor_stats.iou).toBeGreaterThan(0);
  expect(manifest.xor_stats.iou).toBeLessThan(1);

  const viewport = page.locator('.layout-viewport');
  const canvas = viewport.locator('canvas');
  const roundTrip = () => canvas.evaluate((surface: HTMLCanvasElement) => surface.toDataURL());
  const pixelsAreDrawn = () => canvas.evaluate((surface: HTMLCanvasElement) => {
    const rgba = surface.getContext('2d')?.getImageData(0, 0, surface.width, surface.height).data;
    return rgba !== undefined && rgba.some((value, index) => index % 4 === 3 && value > 0);
  });
  await expect(page.locator('.layout-pane .pane-meta')).toHaveText('D0');
  await expect(viewport).toHaveAttribute('data-loaded', 'true');
  await expect.poll(pixelsAreDrawn).toBe(true);
  const baselineImage = await roundTrip();
  const row = page.getByRole('button', { name: candidate.candidate_id, exact: true });
  const [candidateTile] = await Promise.all([
    page.waitForResponse((response) => response.url() === tileURL.href),
    row.click(),
  ]);
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.layout-pane .pane-meta')).toHaveText(candidate.candidate_id);
  await expect(page.locator('.stats-pane .pane-meta')).toHaveText(`${candidate.candidate_id} vs D0`);
  for (const [label, field, precision, unit] of [
    ['FoM', 'fom', 4, '×'], ['Throughput', 'ips_mips', 2, 'MIPS'], ['SS Fmax', 'fmax_ss_mhz', 2, 'MHz'], ['Transistors', 'transistor_count', 0, ''],
  ] as const) {
    const value = new Intl.NumberFormat('en-US', { maximumFractionDigits: precision }).format(candidate[field]);
    const card = page.locator('.metrics-grid .metric').filter({ has: page.getByText(label, { exact: true }) });
    await expect(card.locator('strong')).toHaveText([value, unit].filter(Boolean).join(' '));
  }
  await expect(viewport).toHaveAttribute('data-loaded', 'true');
  await expect.poll(roundTrip).not.toBe(baselineImage);
  await expect.poll(pixelsAreDrawn).toBe(true);
  const candidateImage = await roundTrip();
  await page.locator('.layout-pane').evaluate((pane) => pane.scrollIntoView({ block: 'end' }));
  await page.screenshot({ path: testInfo.outputPath('candidate-layout.png') });

  const xor = page.getByRole('button', { name: 'XOR vs D0' });
  const [candidateDiff] = await Promise.all([
    page.waitForResponse((response) => response.url() === xorURL.href),
    xor.click(),
  ]);
  await expect(xor).toHaveAttribute('aria-pressed', 'true');
  const iou = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(manifest.xor_stats.iou);
  await expect(page.locator('.layout-footer')).toContainText(`IoU ${iou}`);
  await expect.poll(roundTrip).not.toBe(candidateImage);
  await expect.poll(pixelsAreDrawn).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('candidate-xor.png') });

  for (const response of [candidateTile, candidateDiff]) {
    const path = new URL(response.url()).pathname.slice(archive.pathname.length);
    const digest = sums.split('\n').find((line) => line.endsWith(`  ${path}`))?.split(' ')[0];
    expect(response.ok()).toBe(true);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(createHash('sha256').update(await response.body()).digest('hex')).toBe(digest);
  }
  expect(errors).toEqual([]);
});

test('opens the receipt-backed SRAM benchmark without changing the core selection', async ({ page, request, baseURL }, testInfo) => {
  test.skip(!archiveIndex.available || !baseURL, 'No core archive is bundled');
  if (!external) {
    await page.route(`${relay}/state`, (route) => route.fulfill({ json: baseline, headers }));
    await page.route(`${relay}/artifacts/history.json`, (route) => route.fulfill({ json: [], headers }));
    await page.route(`${relay}/stream`, (route) => route.fulfill({ contentType: 'text/event-stream', headers, body: ': standby\n\n' }));
  }
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });

  const manifestURL = new URL('benchmarks/ihp-ibex-sram/layout_manifest.json', baseURL);
  const response = await request.get(manifestURL.href);
  expect(response.ok()).toBe(true);
  const manifest = await response.json();
  expect(manifest.dataset).toBe('published-render');
  expect(manifest.preview_size_px).toEqual([760, 683]);
  expect(manifest.sram_macros.map(({ label }: { label: string }) => label)).toEqual(['Instruction SRAM', 'Data SRAM']);
  const preview = await request.get(new URL(manifest.preview_webp, manifestURL).href);
  expect(preview.ok()).toBe(true);
  expect(createHash('sha256').update(await preview.body()).digest('hex')).toBe(manifest.provenance.preview_sha256);
  const receipt = await request.get(new URL(manifest.receipt_url, manifestURL).href);
  expect(receipt.ok()).toBe(true);
  expect(createHash('sha256').update(await receipt.body()).digest('hex')).toBe(manifest.provenance.receipt_sha256);

  await page.goto('');
  // The initial archive and the remote feed have independent lineage selections.
  if (external) await expect(page.locator('[data-livemode]')).toHaveText('LIVE');
  const baselineRow = page.locator('.lineage-graph').getByRole('button', { name: 'D0', exact: true });
  if (!await baselineRow.count() && await page.getByRole('button', { name: 'All candidates' }).count()) {
    await page.getByRole('button', { name: 'All candidates' }).click();
  }
  await baselineRow.click();
  await expect(page.locator('.stats-pane .pane-header .pane-meta')).toHaveText('D0 vs D0');
  const layout = page.locator('.layout-pane');
  const viewer = layout.locator('.layout-viewport:visible');
  await expect(viewer).toHaveAttribute('data-loaded', 'true');
  const gds = layout.getByRole('link', { name: '.gds', exact: true });
  const baselineDownload = await gds.getAttribute('href');
  await layout.getByRole('button', { name: 'XOR vs D0', exact: true }).click();
  await layout.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(viewer).toHaveAttribute('data-zoom', '1.414');

  const benchmark = layout.getByRole('button', { name: 'Ibex + SRAM benchmark', exact: true });
  const core = layout.getByRole('button', { name: 'Candidate', exact: true });
  await benchmark.click();
  await expect(benchmark).toHaveAttribute('aria-pressed', 'true');
  await expect(viewer).toHaveAttribute('data-loaded', 'true');
  await expect(layout.locator('.pane-header .pane-meta')).toHaveText('IHP SG13G2');
  await expect(layout.getByRole('link', { name: 'Receipt', exact: true })).toHaveAttribute('href',
    new URL(manifest.receipt_url, manifestURL).href);
  await expect(layout.getByRole('button', { name: 'XOR vs D0', exact: true })).toHaveCount(0);
  await expect(baselineRow).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.stats-pane .pane-header .pane-meta')).toHaveText('D0 vs D0');

  await expect(layout.locator('.layout-footer:visible')).toContainText('Published render');
  await expect(layout.getByRole('link', { name: '.gds', exact: true })).toHaveCount(0);
  await expect(layout.getByRole('link', { name: '.rlay', exact: true })).toHaveCount(0);
  await expect(layout.getByRole('button', { name: 'Critical path', exact: true })).toHaveCount(0);
  await expect(layout.getByRole('checkbox')).toHaveCount(0);
  await layout.evaluate((node) => node.scrollIntoView({ block: 'end' }));
  await page.screenshot({ path: testInfo.outputPath('sram-benchmark.png') });

  const banks = layout.getByRole('group', { name: 'SRAM banks' });
  const instruction = banks.getByRole('button', { name: 'Instruction SRAM', exact: true });
  const data = banks.getByRole('button', { name: 'Data SRAM', exact: true });
  const image = () => viewer.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const overview = await image();
  await instruction.click();
  await expect(instruction).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Number(await viewer.getAttribute('data-zoom'))).toBeGreaterThan(1);
  await expect.poll(image).not.toBe(overview);
  const instructionBank = await image();
  await page.screenshot({ path: testInfo.outputPath('sram-instruction.png') });

  await data.click();
  await expect(data).toHaveAttribute('aria-pressed', 'true');
  await expect(instruction).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(image).not.toBe(instructionBank);
  await page.screenshot({ path: testInfo.outputPath('sram-data.png') });
  await data.click();
  await expect(data).toHaveAttribute('aria-pressed', 'false');
  await expect(viewer).toHaveAttribute('data-zoom', '1.000');

  await core.click();
  await expect(core).toHaveAttribute('aria-pressed', 'true');
  await expect(layout.getByRole('button', { name: 'XOR vs D0', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(viewer).toHaveAttribute('data-zoom', '1.414');
  await expect(gds).toHaveAttribute('href', baselineDownload!);

  await benchmark.click();
  await baselineRow.click();
  await expect(core).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});
