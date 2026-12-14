import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // DuckDB is a native addon: load it with plain Node `require` instead of bundling it.
  serverExternalPackages: ["@duckdb/node-api", "@duckdb/node-bindings"],
  // duckdb.node loads libduckdb.so at runtime, which file tracing can't see; ship the whole folder.
  outputFileTracingIncludes: {
    "/api/**": ["./node_modules/@duckdb/node-bindings-linux-x64/**"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
