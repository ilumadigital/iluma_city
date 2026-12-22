import type { NextConfig } from 'next';
const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  serverExternalPackages: ['pdfkit','nodemailer','web-push','socket.io','geo-tz'],
  outputFileTracingExcludes: {
    '/api/city/login-location': ['./node_modules/geo-tz/data/timezones-{now,1970}.geojson.*'],
  },
  outputFileTracingIncludes: {
    '/api/city/login-location': ['./node_modules/geo-tz/data/timezones.geojson.*'],
    '/api/city/financial/**': ['./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans{,-Bold}.ttf'],
    '/api/nexi/**': ['./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans{,-Bold}.ttf'],
    '/pay/**': ['./node_modules/dejavu-fonts-ttf/ttf/DejaVuSans{,-Bold}.ttf']
  }
};
export default nextConfig;
