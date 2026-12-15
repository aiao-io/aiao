/// <reference types='vitest' />
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';
import { VitePWA, VitePWAOptions } from 'vite-plugin-pwa';

const pwaOptions: Partial<VitePWAOptions> = {
  mode: 'development',
  manifest: {
    description: 'Starter kit for modern web applications',
    icons: [
      {
        src: 'pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png'
      },
      {
        src: 'pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png'
      },
      {
        src: 'pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any maskable'
      }
    ],
    name: 'AiaoRX React PWA',
    short_name: 'rx',
    theme_color: '#ffffff'
  },
  includeAssets: ['favicon.svg', 'favicon.ico', 'robots.txt'],
  devOptions: { enabled: false },
  registerType: 'autoUpdate',
  workbox: {
    globPatterns: ['**/*.{js,css,html}', '**/*.{svg,png,jpg,gif}', '**/*.{wasm,data}'],
    // EntityDetail 等懒加载 chunk 已超过 Workbox 默认的 2 MiB 预缓存上限，放宽到 4 MiB。
    maximumFileSizeToCacheInBytes: 4 * 1024 * 1024
  }
};

const sourceConditions = ['@aiao/source', ...defaultClientConditions];

const codemirrorPackages = [
  '@codemirror/commands',
  '@codemirror/language',
  '@codemirror/state',
  '@codemirror/theme-one-dark',
  '@codemirror/view',
  'codemirror'
];

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/apps/dev-rx-react',
  resolve: {
    tsconfigPaths: true,
    conditions: sourceConditions,
    dedupe: codemirrorPackages
  },
  optimizeDeps: {
    include: codemirrorPackages
  },
  server: {
    port: 4201,
    host: '127.0.0.1'
  },
  preview: {
    port: 4173,
    host: '127.0.0.1'
  },
  plugins: [react({}), tailwindcss(), VitePWA(pwaOptions), nxReadySignal()],
  worker: {
    format: 'es' as const,
    plugins: () => [react({})]
  },
  build: {
    outDir: './dist',
    emptyOutDir: true,
    reportCompressedSize: true,
    commonjsOptions: {
      transformMixedEsModules: true
    }
  }
}));
