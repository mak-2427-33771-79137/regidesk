// Production entry file (Hostinger "Entry file": server.js). Starts the built app on the port the host gives.
import { createServer } from 'node:http';
import next from 'next';

const port = Number(process.env.PORT) || 3000;
const app = next({ dev: false, dir: import.meta.dirname });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  createServer((req, res) => handle(req, res)).listen(port, () => console.log(`Regidesk running on port ${port}`));
  // WhatsApp confirmations that are due (10 minutes after approval by default), checked every minute
  import('./lib/guestwa.js').then((m) => m.startGuestWaWorker()).catch((e) => console.error('[regidesk] guest WhatsApp worker not started', e.message));
  import('./lib/cleanup.js').then((m) => m.startCleanup()).catch((e) => console.error('[regidesk] cleanup not started', e.message));
}).catch((err) => {
  console.error('Failed to start', err);
  process.exit(1);
});
