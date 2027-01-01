import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.js',
  fullyParallel: true,
  workers: 4,
  expect: { timeout: 3000 }, // everything is local, so waiting longer only makes failures slow
  use: { ...devices['Pixel 7'], channel: 'msedge' }, // uses the Edge already on Windows
});
