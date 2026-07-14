import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@ai-arena/game-core", "@ai-arena/model-gateway", "@ai-arena/shared"],
  poweredByHeader: false,
};

export default nextConfig;
