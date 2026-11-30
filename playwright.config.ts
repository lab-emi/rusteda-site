import { defineConfig } from '@playwright/test';

const preview = 'http://127.0.0.1:4317/rusteda-site/';
const external = process.env.PLAYWRIGHT_SITE_URL;
export default defineConfig({
  testDir: './tests',
  outputDir: process.env.PLAYWRIGHT_QA_DIR || '/mnt/data2/cgao/demo-rusteda/website-qa',
  use: {
    baseURL: external || preview,
    channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL || 'chrome',
    trace: 'retain-on-failure',
    reducedMotion: 'reduce',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: external ? undefined : {
    command: 'PUBLIC_RELAY_URL=http://127.0.0.1:4318 npm run build && npm run preview -- --ignore-lock --host 127.0.0.1 --port 4317',
    url: preview,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
