import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageBody } from '@/components/shell';

const DOCS: Record<string, { title: string; points: string[] }> = {
  terms: {
    title: 'Terms of use',
    points: [
      'You must be 18 or older to have an account.',
      'Memberships renew every month until you cancel. Cancelling keeps your access until the paid month ends.',
      'Do not copy, record or share premium videos.',
      'We may remove content or suspend accounts that break the content policy. You can appeal.',
    ],
  },
  privacy: {
    title: 'Privacy notice',
    points: [
      'We keep your account details, what you follow, like, save and comment on, your memberships and payment records.',
      'We do not store card numbers. Creators see your public name and username, never your email.',
      'Playback records carry no name and are deleted after 90 days.',
      'You can download your data or delete your account in Settings. Payment records are kept without your name.',
    ],
  },
  'creator-agreement': {
    title: 'Creator agreement',
    points: [
      'You own your videos and give us permission to show them to the audience you choose.',
      'You must hold the rights to everything you upload, including music.',
      'The platform keeps a commission from each payment. The rate is not final.',
      'Payouts need a verified identity and are reviewed by a person.',
    ],
  },
  'content-policy': {
    title: 'Content policy',
    points: [
      'Every video is reviewed by a person before it goes live.',
      'Not allowed: sexual content, anything involving the exploitation of children, hate, threats, scams, and other people’s work without permission.',
      'Report a video, comment or creator from its menu. Copyright complaints use the same menu.',
    ],
  },
};
type Props = { params: Promise<{ doc: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: DOCS[(await params).doc]?.title };
}
export default async function Legal({ params }: Props) {
  const doc = DOCS[(await params).doc];
  if (!doc) notFound();
  return (
    <PageBody>
      <h1 className="mb-4 text-2xl font-bold tracking-tight">{doc.title}</h1>
      <p className="mb-6 rounded-lg bg-marigold px-4 py-3 text-sm font-semibold text-black">
        Draft placeholder. A lawyer has not reviewed this text, and it must be replaced before launch.
      </p>
      <ul className="list-disc space-y-3 pl-5">
        {doc.points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </PageBody>
  );
}
