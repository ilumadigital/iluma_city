import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/home',
    name: 'ILUMA CRM',
    short_name: 'ILM CRM',
    lang: 'el',
    description: 'Ο χώρος εργασίας της ILUMA',
    start_url: '/home',
    scope: '/',
    display: 'standalone',
    background_color: '#f7f8fb',
    theme_color: '#5848d9',
    icons: [
      { src: '/city-icon/192?v=3', sizes: '192x192', type: 'image/png' },
      { src: '/city-icon/512?v=3', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/city-icon/maskable?v=3', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Leads', url: '/leads' },
      { name: 'Εργασίες', url: '/to-do' },
      { name: 'Καταθέσεις', url: '/bank-transfers' },
    ],
  };
}
