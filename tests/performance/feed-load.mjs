// A short local load check, not a capacity claim. Usage: node tests/performance/feed-load.mjs [people] [seconds]
const base = process.env.LOAD_URL ?? 'http://127.0.0.1:4000/api/v1';
const people = Number(process.argv[2] ?? 50);
const seconds = Number(process.argv[3] ?? 15);
const first = await (await fetch(`${base}/feed/reels?limit=10`)).json();
const open = first.items.filter((r) => !r.locked);
if (!open.length) throw new Error('Seed some public reels first (pnpm app does this).');
const steps = {
  feed: () => '/feed/reels?limit=10',
  playback: () => `/videos/${open[Math.floor(Math.random() * open.length)].id}/playback`,
  creator: () => `/creators/${open[0].creator.slug}`,
};
const times = Object.fromEntries(Object.keys(steps).map((k) => [k, []]));
const statuses = {};
const end = Date.now() + seconds * 1000;
await Promise.all(
  Array.from({ length: people }, async () => {
    while (Date.now() < end) {
      for (const [name, path] of Object.entries(steps)) {
        const t = performance.now();
        const r = await fetch(base + path());
        await r.arrayBuffer();
        if (r.ok) times[name].push(performance.now() - t); // a refused request is fast and proves nothing
        statuses[r.status] = (statuses[r.status] ?? 0) + 1;
      }
    }
  }),
);
const at = (sorted, p) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]);
for (const [name, all] of Object.entries(times)) {
  const s = all.sort((a, b) => a - b);
  console.log(
    `${name.padEnd(9)} n=${s.length} p50=${at(s, 0.5)}ms p95=${at(s, 0.95)}ms p99=${at(s, 0.99)}ms`,
  );
}
const total = Object.values(statuses).reduce((a, b) => a + b, 0);
console.log(
  `${people} people, ${seconds}s, ${Math.round(total / seconds)} requests/s, statuses ${JSON.stringify(statuses)}`,
);
