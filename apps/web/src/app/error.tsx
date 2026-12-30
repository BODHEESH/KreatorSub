'use client';
import { Button, Empty } from '@/components/ui';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <Empty title="This page stopped working">
      <p>Reloading usually fixes it.</p>
      <Button onClick={reset}>Reload</Button>
    </Empty>
  );
}
