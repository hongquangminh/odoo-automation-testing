import { defineConfig, devices } from '@playwright/test';
import { defineBddConfig } from 'playwright-bdd';
import { config } from './src/config';

export const STORAGE_STATE = '.auth/user.json';

// Kịch bản cho QC: Gherkin (features/) + Excel (testcases/, được chuyển thành features/_excel/); examples/ là bản mẫu trong git
const bddTestDir = defineBddConfig({
  features: ['features/**/*.feature', 'examples/features/**/*.feature'],
  steps: 'src/bdd/steps.ts',
  outputDir: '.features-gen',
  language: 'vi', // không cần dòng "# language: vi" đầu file
});

export default defineConfig({
  testDir: './tests',
  timeout: 120_000, // POS đóng quầy tải lại trang, trên máy chủ chậm mất cả phút
  expect: { timeout: 10_000 },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: config.url,
    // không đặt thì click/điền chờ tới hết timeout cả kịch bản (2 phút) rồi còn chạy lại 1 lần: một nút sai nhãn làm mất 4 phút
    actionTimeout: 30_000,
    navigationTimeout: 60_000,
    locale: 'en-US',
    // Trace chứa request đăng nhập (mật khẩu/cookie Odoo); báo cáo được chia sẻ cho QC.
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'setup', testDir: './src/setup', testMatch: /.*\.setup\.ts/ },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
      dependencies: ['setup'],
    },
    {
      name: 'qc',
      testDir: bddTestDir,
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
      dependencies: ['setup'],
    },
  ],
});
