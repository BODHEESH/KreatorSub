'use client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  Clapperboard,
  Compass,
  Heart,
  LayoutDashboard,
  LogIn,
  Plus,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { useMe } from '@/lib/hooks';
import { useUi } from '@/lib/store';
import { Avatar, ButtonLink, Sheet } from './ui';

export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d="M6 5h5.4v22H6zM13 16 22 5h6.6l-8 11 8 11H22z" fill="currentColor" />
    </svg>
  );
}

function NavItem({
  href,
  label,
  active,
  children,
  badge,
}: {
  href: string;
  label: string;
  active: boolean;
  children: ReactNode;
  badge?: number;
}) {
  return (
    <Link
      href={href}
      aria-label={badge ? `${label}, ${badge} new` : label}
      aria-current={active ? 'page' : undefined}
      title={label}
      className="group relative grid h-12 w-12 place-items-center rounded-lg transition-colors hover:bg-white/10"
    >
      {children}
      {badge ? (
        <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-heart ring-2 ring-black" />
      ) : null}
    </Link>
  );
}

function Nav() {
  const path = usePathname();
  const { me, loading } = useMe();
  const at = (p: string) => path === p || path.startsWith(`${p}/`);
  const w = (on: boolean) => (on ? 2.8 : 1.8);
  const staff = me?.roles.some((r) => r !== 'CREATOR');
  const main = (
    <>
      <NavItem href="/" label="Reels" active={path === '/'}>
        <Clapperboard size={26} strokeWidth={w(path === '/' || at('/reels'))} />
      </NavItem>
      <NavItem href="/explore" label="Explore" active={at('/explore')}>
        <Compass size={26} strokeWidth={w(at('/explore'))} />
      </NavItem>
      <NavItem href="/create" label="Create" active={at('/create')}>
        <span className="grid h-7 w-7 place-items-center rounded-lg border-2 border-white">
          <Plus size={17} strokeWidth={3} />
        </span>
      </NavItem>
      <NavItem href="/activity" label="Activity" active={at('/activity')} badge={me?.unread}>
        <Heart size={26} strokeWidth={w(at('/activity'))} />
      </NavItem>
    </>
  );
  const who = me ? (
    <NavItem href="/profile" label="Profile" active={at('/profile')}>
      <span className={`rounded-full ${at('/profile') ? 'ring-2 ring-white' : ''}`}>
        <Avatar src={me.avatarUrl} name={me.displayName} size={28} />
      </span>
    </NavItem>
  ) : loading ? (
    <span className="h-12 w-12" />
  ) : (
    <NavItem href="/login" label="Log in" active={at('/login')}>
      <LogIn size={26} strokeWidth={1.8} />
    </NavItem>
  );
  return (
    <>
      <nav
        aria-label="Main"
        className="fixed inset-y-0 left-0 z-30 hidden w-[72px] flex-col items-center gap-2 py-6 md:flex"
      >
        <Link
          href="/"
          aria-label="KreatorSub home"
          className="mb-8 grid h-12 w-12 place-items-center text-marigold"
        >
          <Mark />
        </Link>
        {main}
        {who}
        <div className="mt-auto flex flex-col gap-2">
          {me?.creatorSlug && (
            <NavItem href="/studio" label="Creator studio" active={at('/studio')}>
              <LayoutDashboard size={24} strokeWidth={w(at('/studio'))} />
            </NavItem>
          )}
          {staff && (
            <NavItem href="/admin" label="Admin" active={at('/admin')}>
              <ShieldCheck size={24} strokeWidth={w(at('/admin'))} />
            </NavItem>
          )}
          {me && (
            <NavItem href="/settings" label="Settings" active={at('/settings')}>
              <Settings size={24} strokeWidth={w(at('/settings'))} />
            </NavItem>
          )}
        </div>
      </nav>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(3.25rem+env(safe-area-inset-bottom))] items-start justify-around border-t border-white/10 bg-black pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {main}
        {who}
      </nav>
    </>
  );
}

function Toast() {
  const toast = useUi((s) => s.toast);
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (!toast) return;
    setShown(toast.id);
    const t = setTimeout(() => setShown(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-20 z-50 flex justify-center md:bottom-8"
    >
      {toast && shown === toast.id && (
        <p className="rise rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-black">{toast.text}</p>
      )}
    </div>
  );
}

function LoginPrompt() {
  const { loginFor, askLogin } = useUi();
  const path = usePathname();
  useEffect(() => askLogin(null), [path, askLogin]);
  if (!loginFor) return null;
  const next = encodeURIComponent(path);
  return (
    <Sheet title="Log in to continue" onClose={() => askLogin(null)}>
      <div className="space-y-3 p-5">
        <p className="text-dim">{loginFor}</p>
        <ButtonLink href={`/login?next=${next}`} className="w-full">
          Log in
        </ButtonLink>
        <ButtonLink href={`/register?next=${next}`} tone="quiet" className="w-full">
          Create an account
        </ButtonLink>
      </div>
    </Sheet>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500),
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:bg-white focus:p-2 focus:text-black"
      >
        Skip to content
      </a>
      <Nav />
      <main id="main" className="md:pl-[72px]">
        {children}
      </main>
      <Toast />
      <LoginPrompt />
    </QueryClientProvider>
  );
}
/** Ordinary pages: room for the phone tab bar and a readable width. */
export function PageBody({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div
      className={`mx-auto min-h-dvh px-4 pb-24 pt-6 md:px-8 md:pb-12 md:pt-10 ${wide ? 'max-w-6xl' : 'max-w-xl'}`}
    >
      {children}
    </div>
  );
}
/** Shows children only when signed in. */
export function NeedLogin({ why, children }: { why: string; children: ReactNode }) {
  const { me, loading } = useMe();
  const path = usePathname();
  if (loading) return null;
  if (!me) {
    return (
      <div className="mx-auto max-w-sm px-6 py-20 text-center">
        <p className="text-lg font-semibold">{why}</p>
        <div className="mt-6 flex justify-center gap-3">
          <ButtonLink href={`/login?next=${encodeURIComponent(path)}`}>Log in</ButtonLink>
          <ButtonLink tone="quiet" href={`/register?next=${encodeURIComponent(path)}`}>
            Create an account
          </ButtonLink>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
