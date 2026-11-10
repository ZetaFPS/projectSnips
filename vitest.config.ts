import { defineConfig } from "vitest/config";

export const TEST_ENV = {
  STORAGE_DIR: "./storage-test",
  ALLOWED_ORIGINS: "https://snips.weavoa.com",
  STRIPE_SECRET_KEY: "",
  STRIPE_WEBHOOK_SECRET: "whsec_test_snips",
  TWILIO_ACCOUNT_SID: "",
  TWILIO_AUTH_TOKEN: "",
  TWILIO_FROM_NUMBER: "",
  NODE_ENV: "test",
};

export default defineConfig({
  test: {
    env: TEST_ENV,
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
