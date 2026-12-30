import type { Page, Reel } from '@kreator/contracts';
import type { Metadata } from 'next';
import { Feed } from '@/components/feed';
import { publicGet } from '@/lib/server';

type Props = { params: Promise<{ id: string }> };
const isId = (id: string) => /^[0-9a-f-]{36}$/.test(id);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const page = isId(id) ? await publicGet<Page<Reel>>(`/feed/reels?start=${id}&limit=1`) : null;
  const reel = page?.items.find((r) => r.id === id);
  if (!reel) return { title: 'Reel' };
  const title = `${reel.creator.displayName} on KreatorSub`;
  return {
    title: { absolute: title },
    description: reel.caption,
    openGraph: { title, description: reel.caption, images: reel.posterUrl ? [reel.posterUrl] : [] },
  };
}
export default async function ReelPage({ params }: Props) {
  const { id } = await params;
  return <Feed start={isId(id) ? id : undefined} />;
}
