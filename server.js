// Production entry file (Hostinger "Entry file": server.js). Starts the built app on the port the host gives.
import { createServer } from 'node:http';
import next from 'next';

const port = Number(process.env.PORT) || 3000;
const app = next({ dev: false, dir: import.meta.dirname });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  createServer((req, res) => handle(req, res)).listen(port, () => console.log(`Regidesk running on port ${port}`));
}).catch((err) => {
  console.error('Failed to start', err);
  process.exit(1);
});
