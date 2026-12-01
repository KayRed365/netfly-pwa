import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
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
            urlPattern: /^https:\/\/netfly-api\.onrender\.com\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-cache',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 300,
              },
            },
          },
          {
            // Affiches et images IMDb : elles ne changent jamais pour une
            // même URL, on les garde 30 jours pour éviter de les retélécharger.
            urlPattern: /^https:\/\/m\.media-amazon\.com\/images\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'poster-cache',
              expiration: {
                maxEntries: 400,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
        ],
      },
      manifest: {
        id: '/',
        name: 'Netfly Streaming',
        short_name: 'Netfly',
        description: 'La meilleure plateforme de streaming moderne',
        // Le fond de l'app, pas l'or : sinon la barre système reste dorée.
        theme_color: '#070707',
        background_color: '#070707',
        // display_override est essayé dans l'ordre, display sert de repli.
        // fullscreen -> Android ouvre l'app sans aucune barre (plus de F11).
        // window-controls-overlay -> sur ordinateur, l'interface remonte
        // jusqu'en haut de la fenêtre, les boutons système se superposent.
        display_override: ['fullscreen', 'window-controls-overlay', 'standalone'],
        display: 'standalone',
        orientation: 'any',
        // Sert aussi de signal : si l'app est ouverte avec ce paramètre,
        // c'est qu'elle a été lancée depuis son icône.
        start_url: '/?source=pwa',
        scope: '/',
        categories: ['entertainment', 'video'],
        icons: [
          {
            src: 'favicon.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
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
}));
