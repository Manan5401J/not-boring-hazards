import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.pathname.startsWith('/api/sector') ||
              url.pathname.startsWith('/api/stage1') ||
              url.pathname.startsWith('/api/stage2') ||
              url.pathname.startsWith('/api/cap') ||
              url.pathname.startsWith('/api/history'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'nbh-edge-api-v2',
              expiration: { maxEntries: 100, maxAgeSeconds: 60 * 60 * 12 }
            }
          },
          {
            urlPattern: ({ url }) =>
              url.hostname.includes('world-atlas') || url.pathname.endsWith('countries-110m.json'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'nbh-world-atlas-v1',
              expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 30 }
            }
          },
          {
            urlPattern: ({ url }) =>
              url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com',
            handler: 'CacheFirst',
            options: {
              cacheName: 'nbh-google-fonts-v1',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 }
            }
          }
        ]
      },
      manifest: {
        name: '(! Not Boring) Hazards',
        short_name: 'NB Hazards',
        description: 'Global Omni-Hazard Early Warning & Environmental Intelligence',
        theme_color: '#F7F4EE',
        background_color: '#EFECE6',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 192 192'%3E%3Ccircle cx='96' cy='96' r='90' fill='%23FF331F'/%3E%3Ctext x='96' y='132' text-anchor='middle' font-family='Georgia,serif' font-size='114' font-weight='700' fill='%23FFFFFF'%3E!%3C/text%3E%3C/svg%3E",
            sizes: '192x192',
            type: 'image/svg+xml'
          }
        ]
      }
    })
  ],
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-three': ['three'],
          'vendor-d3': ['d3', 'topojson-client']
        }
      }
    }
  }
});
