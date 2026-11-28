// Runs before any test file imports the app, so config/env.ts sees these values.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgresql://yuna:yuna@localhost:5432/yuna_test";
process.env.JWT_ACCESS_SECRET = "test-access-secret-test-access-secret-0123";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret-test-refresh-secret-0123";
process.env.LOG_LEVEL = "error";
