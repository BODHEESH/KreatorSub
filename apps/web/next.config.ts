import type { NextConfig } from 'next';

const api = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';
const cdn = process.env.CLOUDFRONT_DOMAIN ? ` https://${process.env.CLOUDFRONT_DOMAIN}` : '';
const uploads = process.env.S3_UPLOAD_BUCKET
  ? ` https://${process.env.S3_UPLOAD_BUCKET}.s3.${process.env.AWS_REGION ?? 'ap-south-1'}.amazonaws.com`
  : '';
const dev = process.env.NODE_ENV !== 'production';

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob:${cdn}`,
  `media-src 'self' blob:${cdn}`,
  `connect-src 'self'${dev ? ' ws:' : ''}${cdn}${uploads}`,
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const config: NextConfig = {
  output: process.env.NEXT_STANDALONE ? 'standalone' : undefined,
  poweredByHeader: false,
  compress: process.env.APP_ENV !== 'local', // wasted work when the browser is on the same computer
  devIndicators: false,
  rewrites: async () => [
    { source: '/api/v1/:path*', destination: `${api}/api/v1/:path*` },
    { source: '/media/:path*', destination: `${api}/api/v1/local-media/:path*` },
  ],
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    },
  ],
};
export default config;
