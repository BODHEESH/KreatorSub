'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function LinkTabs({ label, tabs }: { label: string; tabs: [string, string][] }) {
  const path = usePathname();
  return (
    <nav
      aria-label={label}
      className="no-bar -mx-4 mb-8 flex gap-1 overflow-x-auto border-b border-line px-4 md:mx-0 md:px-0"
    >
      {tabs.map(([href, text]) => (
        <Link
          key={href}
          href={href}
          aria-current={path === href ? 'page' : undefined}
          className={`flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm font-semibold ${path === href ? 'border-white' : 'border-transparent text-dim hover:text-white'}`}
        >
          {text}
        </Link>
      ))}
    </nav>
  );
}
