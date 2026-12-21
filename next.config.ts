import createMDX from '@next/mdx';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  pageExtensions: ['js', 'jsx', 'md', 'mdx', 'ts', 'tsx'],
  // Version skew protection: a tab left open across a deploy gets a full
  // reload on its next navigation instead of loading mismatched code. Vercel
  // sets NEXT_DEPLOYMENT_ID when Skew Protection is on in the project settings
  // (Next's build refuses a deploymentId that differs from it, so it comes
  // first); VERCEL_DEPLOYMENT_ID covers deploys without that toggle. Unset
  // locally, where it does nothing.
  deploymentId: process.env.NEXT_DEPLOYMENT_ID ?? process.env.VERCEL_DEPLOYMENT_ID,
  // Anti-framing (clickjacking) on every page and API response. Only
  // frame-ancestors, not a full CSP, so no script or style is affected.
  // X-Frame-Options covers older browsers; frame-ancestors supersedes it.
  // Nothing in the app needs to be framed: silent SSO is a top-level redirect
  // (see src/lib/auth/silent-sso.ts), Stripe and Logto are redirects, and the
  // Colab links open in a new tab.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      // The dashboard is the home page; /dashboard was a 404. Temporary
      // (307), so browsers don't cache it if a /dashboard page ever exists.
      {
        source: '/dashboard',
        destination: '/',
        permanent: false,
      },
      {
        source: '/legal',
        destination: '/legal/privacy',
        permanent: true,
      },
      {
        source: '/settings',
        destination: '/settings/account',
        permanent: true,
      },
      {
        source: '/settings/usage',
        destination: '/settings/balance',
        permanent: true,
      },
      {
        source: '/settings/:section(purchases|credits|manage-credits)/quantum-compute',
        destination: '/settings/manage-credits/purchase',
        permanent: true,
      },
      {
        source: '/settings/purchases/:path*',
        destination: '/settings/manage-credits/:path*',
        permanent: true,
      },
      {
        source: '/settings/credits/:path*',
        destination: '/settings/manage-credits/:path*',
        permanent: true,
      },
      {
        source: '/settings/share-credits',
        destination: '/settings/manage-credits/share',
        permanent: true,
      },
      {
        source: '/settings/refer-earn',
        destination: '/settings/rewards',
        permanent: true,
      },
      {
        source: '/settings/purchase-history',
        destination: '/settings/payment-and-history',
        permanent: true,
      },
    ];
  },
}

const withMDX = createMDX({
  extension: /\.mdx?$/,
  options: {
    remarkPlugins: ['remark-gfm'],
    rehypePlugins: [],
  },
})

export default withMDX(nextConfig)
