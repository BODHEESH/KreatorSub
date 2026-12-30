import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRoot } from '@kreator/config';
import { createApp, openApi } from './app.js';

const app = await createApp();
const dir = join(findRoot(), 'docs/api');
mkdirSync(dir, { recursive: true });
const doc = openApi(app);
writeFileSync(join(dir, 'openapi.json'), JSON.stringify(doc, null, 2) + '\n');
console.log(`Wrote docs/api/openapi.json with ${Object.keys(doc.paths).length} paths.`);
await app.close();
process.exit(0);
