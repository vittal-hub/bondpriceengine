import { createApp } from './api/app.js';
import { loadConfig } from './config.js';
import { createContainer } from './container.js';

const config = loadConfig();
const container = await createContainer(config);
const app = createApp(container);

// Express 5 passes a listen failure (e.g. EADDRINUSE) to this callback instead of throwing.
const server = app.listen(config.port, config.host, (error?: Error) => {
  if (error) {
    container.logger.fatal({ err: error, port: config.port, host: config.host }, 'could not start HTTP server');
    void container.close().finally(() => process.exit(1));
    return;
  }
  container.logger.info({ port: config.port, host: config.host }, 'bond pricing engine listening');
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  container.logger.info({ signal }, 'shutting down');
  server.close(async () => {
    await container.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref(); // do not hang forever on stuck connections
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
