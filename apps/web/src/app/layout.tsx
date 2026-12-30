import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.WEB_ORIGIN ?? 'http://localhost:3000'),
  title: { default: 'KreatorSub', template: '%s | KreatorSub' },
  description: 'Short videos from independent creators, with memberships that support them.',
};
export const viewport: Viewport = {
  themeColor: '#000000',
  viewportFit: 'cover',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-IN">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
