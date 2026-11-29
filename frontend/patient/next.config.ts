// purpose: Next.js configuration for @vani/patient with workspace package transpilation.
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@vani/api-client", "@vani/funnel", "@vani/templates", "@vani/schema"],
  images: {
    unoptimized: true,
  },
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ".ts": [".ts", ".tsx", ".js"],
      ".tsx": [".tsx", ".ts"],
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default nextConfig;
