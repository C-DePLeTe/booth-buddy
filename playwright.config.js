import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.js',
  fullyParallel: true,
  workers: 4,
  use: { ...devices['Pixel 7'], channel: 'msedge' }, // uses the Edge already on Windows
});
