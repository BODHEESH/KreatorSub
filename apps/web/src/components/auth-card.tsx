'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { Mark } from './shell';

export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto grid min-h-[90dvh] max-w-sm content-center px-5 py-10">
      <span className="mb-5 text-marigold">
        <Mark size={40} />
      </span>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">{title}</h1>
      <Suspense>{children}</Suspense>
    </div>
  );
}
/** After signing in, go back to where the person was. Only paths on this site are allowed. */
export function useEnter() {
  const router = useRouter();
  const client = useQueryClient();
  const next = useSearchParams().get('next') ?? '/';
  const safe = /^\/(?![/\\])/.test(next) ? next : '/';
  return {
    next: safe,
    enter: async (to = safe) => {
      client.clear();
      router.replace(to);
    },
  };
}
