import type { Page } from '@kreator/contracts';

/** Keyset paging over (time desc, id desc). The cursor is opaque to clients. */
export function cursorWhere(cursor: string | undefined, field: string) {
  if (!cursor) return {};
  const [ms, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const at = new Date(Number(ms));
  if (!id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/.test(id)) return {};
  return { OR: [{ [field]: { lt: at } }, { [field]: at, id: { lt: id } }] };
}
export const byNewest = (field: string) => [{ [field]: 'desc' as const }, { id: 'desc' as const }];

export function toPage<R extends { id: string }, T>(
  rows: R[],
  limit: number,
  at: (r: R) => Date,
  map: (r: R) => T,
): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const more = rows.length > limit && last;
  return {
    items: items.map(map),
    nextCursor: more ? Buffer.from(`${at(last).getTime()}|${last.id}`).toString('base64url') : null,
  };
}
