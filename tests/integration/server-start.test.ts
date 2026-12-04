/**
 * The server entry point must fail loudly when it cannot listen. Express 5 reports a listen
 * error through the callback rather than throwing, so ignoring it logged "listening" and
 * exited 0 when the port was taken.
 */
import { spawn } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

describe('server start-up', () => {
  it('exits with code 1 and logs the error when the port is already in use', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address() as AddressInfo;
    try {
      const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
        cwd: ROOT,
        env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', WORKER_THREADS: '0', MONGODB_URI: '', STATIC_DIR: '', LOG_LEVEL: 'info' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
      const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));

      expect(code).toBe(1);
      expect(output).toContain('could not start HTTP server');
      expect(output).not.toContain('bond pricing engine listening');
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });
});
