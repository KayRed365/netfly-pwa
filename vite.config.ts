import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const UPSTREAM = env.API_UPSTREAM || env.VITE_API_BASE_URL || 'https://netfly-api-temp-production.up.railway.app';
  const API_KEY_DEV = env.API_KEY || env.VITE_API_KEY || '';
  return {
  server: {
    host: "::",
    port: 8080,
    // En dev, on reproduit le BFF : `/api/*` est proxifié vers l'upstream,
    // et le proxy ajoute l'en-tête X-API-Key pour rester cohérent avec la prod.
    proxy: {
      '/api': {
        target: UPSTREAM,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, ''),
        headers: API_KEY_DEV ? { 'X-API-Key': API_KEY_DEV } : undefined,
      },
    },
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
    }),
    {
      // esbuild can minify `condition ? .175 : 0` into `condition?.175:0`.
      // That token is rejected by Chromium 66 although it is a ternary decimal.
      name: 'android-66-ternary-decimal-spacing', // verified against Chromium 66 syntax
      enforce: 'post',
      generateBundle(_options, bundle) {
        for (const output of Object.values(bundle)) {
          if (output.type === 'chunk') {
            output.code = output.code.replace(/\?\.(?=\d)/g, '? .');
          }
        }
      },
    },
  ].filter(Boolean),
  // Keep the emitted bundle parseable by Android 9 System WebView (Chromium 66).
  esbuild: { target: 'es2015' },
  build: {
    // Android 9 devices can ship an old System WebView (Chrome 66).
    // Transpile optional chaining, nullish coalescing and newer syntax so
    // the remotely loaded PWA can boot inside the native Tauri WebView.
    target: 'es2015',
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
