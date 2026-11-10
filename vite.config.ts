import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
// En développement : /api est relayé vers API_UPSTREAM avec la clé API_KEY lues dans .env (jamais envoyées au navigateur)
const env = loadEnv(mode, process.cwd(), '');
return {
  server: {
    host: "::",
    port: 8080,
    proxy: env.API_UPSTREAM ? {
      '/api': {
        target: env.API_UPSTREAM,
        changeOrigin: true,
        rewrite: (p: string) => p.replace(/^\/api/, ''),
        headers: env.API_KEY ? { 'X-API-Key': env.API_KEY } : {},
      },
    } : undefined,
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'robots.txt', 'favicon.png'],
      workbox: {
        navigateFallbackDenylist: [/^\/api\//, /vidzy/, /uqload/, /fsvid/, /kakaflix/, /multiup/, /voe\.sx/, /bysewihe/],
        runtimeCaching: [
          {
            urlPattern: /\/api\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-cache',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 300,
              },
            },
          },
        ],
      },
      manifest: {
        name: 'Netfly Streaming',
        short_name: 'Netfly',
        description: 'La meilleure plateforme de streaming moderne',
        theme_color: '#d4af67',
        background_color: '#050505',
        display: 'standalone',
        orientation: 'any',
        icons: [
          {
            src: 'favicon.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'favicon.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: 'favicon.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      devOptions: {
        enabled: true
      }
    })
  ].filter(Boolean),
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          utils: ['lucide-react', 'lottie-web', 'pako', 'simple-peer'],
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
};
});
