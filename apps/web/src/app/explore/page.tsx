'use client';
import { CATEGORIES, type CreatorCard, type Reel } from '@kreator/contracts';
import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CreatorRow, ReelGrid, ReelTiles } from '@/components/grid';
import { PageBody } from '@/components/shell';
import { Empty, Loaded } from '@/components/ui';
import { useGet } from '@/lib/hooks';

function Results({ q }: { q: string }) {
  const r = useGet<{ creators: CreatorCard[]; reels: Reel[] }>(`/search?q=${encodeURIComponent(q)}`);
  return (
    <Loaded q={r}>
      {({ creators, reels }) =>
        creators.length + reels.length === 0 ? (
          <Empty title={`Nothing found for “${q}”`}>Try a shorter word or a creator’s username.</Empty>
        ) : (
          <>
            {creators.length > 0 && (
              <section className="mb-8">
                <h2 className="mb-2 text-lg font-semibold">Creators</h2>
                <div className="grid sm:grid-cols-2">
                  {creators.map((c) => (
                    <CreatorRow key={c.id} c={c} />
                  ))}
                </div>
              </section>
            )}
            {reels.length > 0 && (
              <section>
                <h2 className="mb-3 text-lg font-semibold">Reels</h2>
                <ReelTiles reels={reels} />
              </section>
            )}
          </>
        )
      }
    </Loaded>
  );
}
export default function Explore() {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  return (
    <PageBody wide>
      <h1 className="sr-only">Explore</h1>
      <div className="relative mb-4">
        <Search size={18} aria-hidden className="absolute left-3.5 top-3.5 text-dim" />
        <input
          type="search"
          aria-label="Search creators and reels"
          placeholder="Search creators and reels"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={80}
          className="!pl-10"
        />
      </div>
      {q ? (
        <Results q={q} />
      ) : (
        <>
          <div
            role="group"
            aria-label="Category"
            className="no-bar -mx-4 mb-4 flex gap-2 overflow-x-auto px-4"
          >
            {['', ...CATEGORIES].map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={category === c}
                onClick={() => setCategory(c)}
                className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-medium ${category === c ? 'bg-white text-black' : 'bg-raised2 hover:bg-line'}`}
              >
                {c || 'All'}
              </button>
            ))}
          </div>
          <ReelGrid
            key={category}
            path={`/feed/explore${category ? `?category=${category}` : ''}`}
            empty={<Empty title="Nothing here yet">No reels in this category so far.</Empty>}
          />
        </>
      )}
    </PageBody>
  );
}
