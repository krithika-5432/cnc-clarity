import type { NextConfig } from "next";

// Single origin (A4): the browser calls /api/v1 on the web origin. In development Next.js proxies it to
// the API; in production Caddy routes /api/* to the API service and everything else to Next.js.
const apiInternal = process.env.API_INTERNAL_URL ?? "http://localhost:8000";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      // 'wasm-unsafe-eval' permits compiling WebAssembly only (the 3D model's mesh decoder), not JavaScript eval.
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'" + (process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""),
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  poweredByHeader: false,
  // Compression is done by the reverse proxy (Caddy). Next.js gzip would buffer Server-Sent Events.
  compress: false,
  // Local CPU inference can take over a minute; the default 30 s dev proxy timeout is too short.
  experimental: { proxyTimeout: 300_000 },
  images: { formats: ["image/avif", "image/webp"] },
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${apiInternal}/api/v1/:path*` }];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
