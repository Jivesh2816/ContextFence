import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname, "server-only": `${import.meta.dirname}/ui/empty.ts` } },
  test: { include: ["lib/**/*.test.ts", "app/**/*.test.ts"] },
});
