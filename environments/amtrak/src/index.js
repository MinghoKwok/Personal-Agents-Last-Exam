// Entry point: `node src/index.js` (PORT, FIXTURE, SEED, STATE_FILE, ENV_ADMIN_TOKEN env vars).
import { createServer } from './server.js';

const port = Number(process.env.PORT || 8080);
const server = createServer({
  fixture: process.env.FIXTURE || 'default',
  seed: process.env.SEED,
  stateFile: process.env.STATE_FILE,
  adminToken: process.env.ENV_ADMIN_TOKEN,
});
server.listen(port, process.env.HOST || '127.0.0.1', () => {
  const s = server.store.state;
  console.log(`Amtrak environment on http://${process.env.HOST || '127.0.0.1'}:${port}  fixture=${s.fixture} seed=${s.seed} clock=${s.clock}`);
});
