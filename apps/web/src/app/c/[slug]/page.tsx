import type { Metadata } from 'next';
import { publicGet } from '@/lib/server';
import { Storefront, type StorefrontData } from './storefront';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const c = await publicGet<StorefrontData>(`/creators/${encodeURIComponent(slug)}`);
  if (!c) return { title: 'Creator' };
  return {
    title: `${c.displayName} (@${c.slug})`,
    description: c.bio,
    alternates: { canonical: `/c/${c.slug}` },
    openGraph: { title: c.displayName, description: c.bio, images: c.avatarUrl ? [c.avatarUrl] : [] },
  };
}
export default async function StorefrontPage({ params }: Props) {
  return <Storefront slug={decodeURIComponent((await params).slug)} />;
}
