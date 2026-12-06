const isTestEnvironment = process.env.NEXT_PUBLIC_ENVIRONMENT === 'test';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  compress: true,
  output: 'standalone',
  ...(isTestEnvironment ? { devIndicators: false } : {}),
  // Install metadata must be in the initial head for Apple/browser install discovery.
  htmlLimitedBots: /.*/,
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
        pathname: '/**',
      },
      {
        protocol: 'http',
        hostname: '127.0.0.1',
        port: '5001',
        pathname: '/**',
      },
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '5001',
        pathname: '/**',
      },
    ],
  },
  typedRoutes: true,
  async headers() {
    return [
      {
        source: '/hosting/:path*',
        headers: [
          {
            key: 'Referrer-Policy',
            value: 'no-referrer',
          },
        ],
      },
    ];
  },
  experimental: {
    agentUpgrade: isTestEnvironment ? false : 'security',
    serverActions: {
      bodySizeLimit: '10mb',
    },
  },
};

module.exports = nextConfig;
