import { defineConfig } from "vitest/config";

// Plain Node: the tests cover the shared core and the Worker's pure helpers, no Workers runtime needed.
export default defineConfig({ test: { include: ["tests/**/*.test.ts"], environment: "node" } });
