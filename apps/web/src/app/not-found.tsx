import { ButtonLink, Empty } from '@/components/ui';

export default function NotFound() {
  return (
    <Empty title="This page does not exist">
      <p>The link may be old or mistyped.</p>
      <ButtonLink href="/">Go to reels</ButtonLink>
    </Empty>
  );
}
