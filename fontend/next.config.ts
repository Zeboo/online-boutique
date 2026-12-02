import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the development status pill out of the storefront UI. This does not
  // disable Next.js caching or hide compile/runtime errors.
  devIndicators: false,
  /* config options here */
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
  async rewrites() {
    const configuredApiOrigin = process.env.API_INTERNAL_URL ??
      (process.env.NODE_ENV === "development" ? "http://127.0.0.1:3001" : undefined);

    if (!configuredApiOrigin) {
      throw new Error(
        "API_INTERNAL_URL must be set to the deployed API origin before building the production storefront.",
      );
    }
    const apiOrigin = configuredApiOrigin.replace(/\/+$/, "");

    return [
      {
        source: "/api/:path*",
        destination: `${apiOrigin}/api/:path*`,
      },
      {
        source: "/uploads/:path*",
        destination: `${apiOrigin}/uploads/:path*`,
      },
    ];
  },
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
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
