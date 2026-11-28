import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ".ts": [".ts", ".tsx", ".js"],
      ".tsx": [".tsx", ".ts"],
    };
    return config;
  },
};

export default nextConfig;
