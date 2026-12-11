import type { NextConfig } from "next";
const backend = process.env.BACKEND_URL || "http://127.0.0.1:5000";
const nextConfig: NextConfig = {
  output: "standalone",
  experimental: { useTypeScriptCli: false },
  turbopack: {
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${backend}/api/:path*` },
      { source: "/media/:path*", destination: `${backend}/media/:path*` },
    ];
  },
};
export default nextConfig;
