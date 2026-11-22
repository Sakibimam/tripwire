import { defineConfig } from "vite";

// Extra hostnames (comma separated) for serving behind a proxy; Vite's host check stays on otherwise.
const allowedHosts = (process.env.TRIPWIRE_ALLOWED_HOSTS ?? "").split(",").filter(Boolean);

export default defineConfig({
  base: "./",
  server: { allowedHosts },
  preview: { allowedHosts },
  build: { target: "es2022" },
});
