import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const port = process.env.API_PORT || '3000';
assert.match(port, /^[1-9]\d{0,4}$/);
const base = new URL(`http://127.0.0.1:${port}`);
for (const [path, status] of [
  ['live', 'ok'],
  ['ready', 'ready'],
]) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(new URL(`/health/${path}`, base), {
        signal: AbortSignal.timeout(3500),
        redirect: 'error',
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status });
      console.log(`GET /health/${path} 200 ${status}`);
      break;
    } catch {
      if (attempt >= 15) throw new Error(`Health check failed: ${path}`);
      await delay(1000);
    }
  }
}
