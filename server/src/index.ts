import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { app } from './app.ts';
import { config } from './config.ts';
import { applySchema, db, feedDb } from './db.ts';
import { importCatalogue } from './modules/ai/catalogue.ts';
import { loadLines, writeLines } from './modules/ai/lines.ts';
import { ensureAdmin } from './modules/auth/auth.ts';
import { ensureDemoMatch, startFeed, stopFeed } from './modules/feed/bowl.ts';
import { startHub, stopHub } from './modules/feed/hub.ts';

await applySchema();
await ensureAdmin();
await ensureDemoMatch();
await importCatalogue();
await loadLines();

const server = createServer(app);
await startHub(server);
startFeed();
void writeLines();
server.listen(config.PORT, () => console.log(`listening on ${(server.address() as AddressInfo).port}`));

process.once('SIGTERM', async () => {
  server.close();
  await stopFeed();
  await stopHub();
  await Promise.all([db.end(), feedDb.end()]);
  process.exit(0);
});
