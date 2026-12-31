import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.prod.config';

// Android Pixel 7 smoke suite: critical production flows, bounded runtime.
export default defineConfig({
  ...baseConfig,
  testMatch: [
    '**/phase59-B1-webview-loopback.spec.ts',
    '**/phase59-B2-torrent-no-magnet-iframe.spec.ts',
    '**/phase59-B3-qualite-reelle.spec.ts',
    '**/phase59-B4-pvalley-parity.spec.ts',
    '**/phase59-B5-download-modal.spec.ts',
    '**/phase59-B6-live-hero-statuts.spec.ts',
    '**/phase59-B7-torrent-infos.spec.ts',
    '**/phase59-B8-clipboard-download.spec.ts',
    '**/direct-stream-real.spec.ts',
    '**/sources-vikings-real.spec.ts',
    '**/vikings-direct-jvm.spec.ts',
    '**/live-detail-real.spec.ts',
    '**/ota-android-real.spec.ts',
    '**/age-filter-real.spec.ts',
    '**/profiles-isolation-real.spec.ts',
  ],
});
