const backend = process.env.BACKEND_URL || "http://127.0.0.1:8000";

export default {
  output: "standalone",
  experimental: { proxyTimeout: 205_000 },
  devIndicators: false,
  async rewrites() {
    return [
      { source: "/api/settings/models", destination: `${backend}/api/settings/models` },
      { source: "/api/projects/:path*", destination: `${backend}/api/projects/:path*` },
      { source: "/api/knowledge/:path*", destination: `${backend}/api/knowledge/:path*` },
    ];
  },
};
