import type { MetadataRoute } from 'next';

/** Name and icon when someone adds the app to their phone's home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'KreatorSub',
    short_name: 'KreatorSub',
    start_url: '/',
    display: 'standalone',
    background_color: '#000000',
    theme_color: '#000000',
    icons: [
      { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
