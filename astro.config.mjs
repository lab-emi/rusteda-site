import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: process.env.SITE_URL || 'https://lab-emi.github.io',
  base: process.env.SITE_BASE ?? '/rusteda-site',
  output: 'static',
  integrations: [react()],
  vite: { plugins: [tailwindcss()] },
});
