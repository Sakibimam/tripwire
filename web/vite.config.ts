import { readdirSync, readFileSync } from "node:fs";
import { defineConfig } from "vite";

// Extra hostnames (comma separated) for serving behind a proxy; Vite's host check stays on otherwise.
const allowedHosts = (process.env.TRIPWIRE_ALLOWED_HOSTS ?? "").split(",").filter(Boolean);

// The test count on the page is read from the Foundry suites at build time, never typed in.
const testDir = new URL("../test/", import.meta.url);
const perSuite = readdirSync(testDir).filter((f) => f.endsWith(".t.sol"))
  .map((f) => (readFileSync(new URL(f, testDir), "utf8").match(/function (?:test|invariant)\w*\s*\(/g) ?? []).length)
  .filter((n) => n > 0);

export default defineConfig({
  base: "./",
  server: { allowedHosts },
  preview: { allowedHosts },
  build: { target: "es2022" },
  define: {
    __TEST_COUNT__: JSON.stringify(perSuite.reduce((a, b) => a + b, 0)),
    __TEST_SUITES__: JSON.stringify(perSuite.length),
  },
});
