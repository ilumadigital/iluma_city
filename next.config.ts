import type { NextConfig } from 'next';
const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  serverExternalPackages: ['pdfkit','nodemailer'],
  outputFileTracingIncludes: {
    '/api/city/financial/**': ['./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf'],
    '/pay/**': ['./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf']
  }
};
export default nextConfig;
