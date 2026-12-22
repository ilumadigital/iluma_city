import type { NextConfig } from 'next';
const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  serverExternalPackages: ['pdfkit','nodemailer','web-push','socket.io'],
  outputFileTracingIncludes: {
    '/api/city/financial/**': ['./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans{,-Bold}.ttf'],
    '/api/nexi/**': ['./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans{,-Bold}.ttf'],
    '/pay/**': ['./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans{,-Bold}.ttf']
  }
};
export default nextConfig;
