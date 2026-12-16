/* 실제 브라우저 시험 설정 — 시험 환경 전용.
   ⚠️ 운영 주소를 가리키지 않는다. 127.0.0.1 로 띄운 시험 서버만 본다. */
export default {
  testDir: ".",
  testMatch: "**/*.spec.mjs",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: "../../playwright-report.json" }]],
  use: {
    baseURL: process.env.APP_URL || "http://127.0.0.1:8787",
    headless: true,
    screenshot: "only-on-failure",
    video: "off",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
};
