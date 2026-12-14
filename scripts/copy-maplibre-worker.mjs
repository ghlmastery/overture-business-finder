// MapLibre v6 loads its web worker from a separate file that bundlers don't copy.
// Serve it from /public instead (run automatically after npm install).
import { copyFileSync } from "node:fs";
copyFileSync(
  new URL("../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url),
  new URL("../public/maplibre-gl-worker.mjs", import.meta.url),
);
