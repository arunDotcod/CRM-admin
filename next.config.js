// Dotcod Admin (Slice BO, BO16). `next build` writes a static export to `out/` that nginx serves
// as plain files: there is no Node process in production.
//
// Static export cannot run rewrites() or headers(), so nginx takes over both jobs; see
// deploy/nginx-admin.conf.example. It proxies same-origin /api/v1/admin/* to the Nest API (the
// staff refresh cookie `dotcod_admin_rt`, Path /api/v1/admin/auth, SameSite=Strict, stays
// first-party; Origin is passed through and must equal ADMIN_PORTAL_ORIGIN) and sets the staff
// security headers (no framing, no referrer, noindex).
//
// `next dev` has no nginx in front, so the API rewrite is kept for development only (dev still
// applies rewrites under `output: 'export'`; production builds never see it).
const API_PROXY_TARGET = process.env.API_PROXY_TARGET || 'http://127.0.0.1:4100';
const isDev = process.env.NODE_ENV !== 'production';

const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  output: 'export',
  trailingSlash: true,
  poweredByHeader: false,
};

if (isDev) {
  nextConfig.rewrites = async () => ({
    beforeFiles: [
      {
        source: '/api/v1/admin/:path*',
        destination: `${API_PROXY_TARGET.replace(/\/$/, '')}/api/v1/admin/:path*`,
      },
    ],
  });
}

module.exports = nextConfig;
