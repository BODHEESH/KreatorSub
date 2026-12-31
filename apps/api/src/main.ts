import { warmDb } from '@kreator/database';
import { LocalStorage } from '@kreator/media';
import { Core } from './common/core.js';
import { createApp } from './app.js';

const app = await createApp();
const { config, db, storage } = app.get(Core);
await warmDb(db).catch(() => {}); // the health check reports a database that is down
if (storage instanceof LocalStorage) void storage.warm();
await app.listen(config.API_PORT, config.API_HOST);
console.log(
  `API listening on ${config.API_HOST}:${config.API_PORT} (payments: ${config.PAYMENT_PROVIDER}, storage: ${config.STORAGE_DRIVER}).`,
);
