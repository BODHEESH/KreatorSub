'use client';
import { useEffect, useState } from 'react';

/** A search box that waits until typing stops. Returns the box and the settled text. */
export function useFind(label: string) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);
  return {
    q: encodeURIComponent(q),
    box: (
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="max-w-sm"
      />
    ),
  };
}
