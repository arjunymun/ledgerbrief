import type { NextConfig } from "next";

const tracedAssets = [
  "./migrations/**/*",
  "./data/ledgers/**/*",
  "./evals/**/*",
  "./node_modules/@electric-sql/pglite/dist/**/*",
];

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg", "unpdf"],
  outputFileTracingIncludes: {
    "/": tracedAssets,
    "/api/**": tracedAssets,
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
