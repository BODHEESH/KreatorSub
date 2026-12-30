import { Core } from './common/core.js';
import { createApp } from './app.js';

const app = await createApp();
const { config } = app.get(Core);
await app.listen(config.API_PORT, config.API_HOST);
console.log(
  `API listening on ${config.API_HOST}:${config.API_PORT} (payments: ${config.PAYMENT_PROVIDER}, storage: ${config.STORAGE_DRIVER}).`,
);
