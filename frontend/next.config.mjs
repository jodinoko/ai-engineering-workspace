const backend = process.env.BACKEND_URL || "http://127.0.0.1:8000";

export default {
  output: "standalone",
  devIndicators: false,
  async rewrites() {
    return [{ source: "/api/settings/models", destination: `${backend}/api/settings/models` }];
  },
};
