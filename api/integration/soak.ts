import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { PrismaClient } from '@prisma/client';

const execute = promisify(execFile);

// Only the disposable harness can enter here. Sample process counters without argv.
export async function soak(admin: PrismaClient, base: string, token: string, dbBefore: number) {
  const host = process.env.PGHOST;
  const python = process.env.PENDANT_PYTHON;
  if (!host?.startsWith('/tmp/pendant-') || process.env.NODE_ENV !== 'test' || !python)
    throw Error('Use make soak');
  const postmaster = Number((await readFile(host + '/data/postmaster.pid', 'utf8')).split('\n')[0]);
  const seconds = Number(process.env.PENDANT_SOAK);
  assert.ok(Number.isInteger(seconds) && seconds >= 60 && seconds <= 3600);
  const start = performance.now();
  const paths = ['today', 'recordings?limit=10', 'conversations', 'tasks', 'journals', 'points'];
  const times: number[] = [];
  let finished = false,
    failed = false;
  const child = execute(python, ['-m', 'tests.speech_smoke', 'benchmark'], {
    cwd: 'worker',
    timeout: 1800000,
  })
    .then(({ stdout }) => {
      const line = stdout.split('\n').find((x) => x.startsWith('{"model":'));
      if (!line) throw Error();
      return JSON.parse(line);
    })
    .catch(() => {
      failed = true;
      return null;
    })
    .finally(() => {
      finished = true;
    });
  let rss = 0,
    cpu = 0,
    pool = 0,
    backlog = 0,
    errors = 0;
  while (!failed && (!finished || performance.now() - start < seconds * 1000)) {
    const at = performance.now();
    const r = await fetch(base + '/v1/' + paths[times.length % paths.length], {
      headers: { authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(6000),
    });
    await r.arrayBuffer();
    if (!r.ok) errors++;
    times.push(performance.now() - at);
    const rows = (await execute('ps', ['-axo', 'pid=,ppid=,rss=,%cpu='])).stdout
      .trim()
      .split('\n')
      .map((s) => s.trim().split(/\s+/).map(Number));
    const ids = new Set([postmaster, process.pid]);
    let size = 0;
    while (size !== ids.size) {
      size = ids.size;
      for (const [p, parent] of rows) if (parent && p && ids.has(parent)) ids.add(p);
    }
    const processes = rows.filter((row) => ids.has(row[0] ?? 0));
    rss = Math.max(
      rss,
      processes.reduce((a, row) => a + (row[2] ?? 0), 0),
    );
    cpu = Math.max(
      cpu,
      processes.reduce((a, row) => a + (row[3] ?? 0), 0),
    );
    const [sample] = await admin.$queryRaw<{ used: number; waiting: number }[]>`
     SELECT (SELECT count(*)::int FROM pg_stat_activity WHERE usename='pendant_api') AS used,
     (SELECT count(*)::int FROM jobs WHERE status IN ('queued','running')) AS waiting`;
    pool = Math.max(pool, sample?.used ?? 0);
    backlog = Math.max(backlog, sample?.waiting ?? 0);
    await delay(Math.max(0, 1150 - (performance.now() - at)));
  }
  const result = await child;
  assert.ok(result);
  const bytes = await databaseBytes(admin);
  times.sort((a, b) => a - b);
  console.log(
    'soak_metrics',
    JSON.stringify({
      requests: times.length,
      seconds: Math.round((performance.now() - start) / 1000),
      errors,
      p95Ms: Math.ceil(times[Math.ceil(0.95 * times.length) - 1] ?? 0),
      maxMs: Math.ceil(times.at(-1) ?? 0),
      sampledPeakRssMiB: Math.ceil(rss / 1024),
      sampledPeakCpuPercent: Math.round(cpu),
      peakApiConnections: pool,
      databaseGrowthBytes: bytes - dbBefore,
      recordingBytes: Number(
        (await admin.recordings.aggregate({ _sum: { size_bytes: true } }))._sum.size_bytes,
      ),
      peakBacklog: backlog,
      speech: result,
    }),
  );
  assert.equal(errors, 0);
}
export async function databaseBytes(admin: PrismaClient) {
  const [r] = await admin.$queryRaw<
    { bytes: bigint }[]
  >`SELECT pg_database_size(current_database()) AS bytes`;
  return Number(r?.bytes);
}
