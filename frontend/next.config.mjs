const backend = process.env.BACKEND_URL || "http://127.0.0.1:8000";

export default {
  output: "standalone",
  experimental: { proxyTimeout: 450_000 },
  devIndicators: false,
  async rewrites() {
    return [
      { source: "/api/settings/:path*", destination: `${backend}/api/settings/:path*` },
      { source: "/api/projects/:path*", destination: `${backend}/api/projects/:path*` },
      { source: "/api/knowledge/:path*", destination: `${backend}/api/knowledge/:path*` },
    ];
  },
};
