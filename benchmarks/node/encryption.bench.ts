/**
 * @fileoverview T080 — End-to-end encryption performance benchmark.
 *
 * Measures encrypted vs unencrypted baselines for `create`, `find`, and
 * `batch-save(200 rows × 4 encrypted columns = 800 encrypted cells)` operations
 * using the PGlite adapter (Node.js compatible). Results are archived to
 * `benchmarks/reports/encryption-<timestamp>.json` per spec SC-004.
 *
 * Run:
 *   node --experimental-strip-types benchmarks/node/encryption.bench.ts
 *   # or:
 *   pnpm tsx benchmarks/node/encryption.bench.ts
 *
 * Note: wa-sqlite requires a browser environment with OPFS / IDB and cannot
 * run in Node.js. PGlite (memory store) covers the Node-side baseline.
 *
 * @see requirements/stories/future/US-803-local-encryption.md
 * @see .specify/memory/constitution.md「IV. Performance Requirements」
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { EncryptedUser } from '@aiao/rx-test/encrypted';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** 全表查询条件（与 scenarios 中一致） */
const ALL_QUERY = { where: { combinator: 'and' as const, rules: [] } };

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface BenchMetric {
  name: string;
  samples: number;
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export interface EncryptionBenchSection {
  adapter: string;
  vfs: string;
  encrypted: BenchMetric[];
  unencrypted: BenchMetric[];
}

export interface EncryptionBenchReport {
  ts: string;
  version: string;
  sections: EncryptionBenchSection[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const WARMUP = 5;
const SAMPLES = 50;

function percentile(sorted: ReadonlyArray<number>, p: number): number {
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

function summarise(name: string, ms: ReadonlyArray<number>): BenchMetric {
  const sorted = [...ms].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  const avg = sorted.length ? sum / sorted.length : 0;
  return {
    name,
    samples: sorted.length,
    minMs: sorted[0] ?? 0,
    avgMs: avg,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted[sorted.length - 1] ?? 0
  };
}

function print(m: BenchMetric) {
  console.log(
    `  [${m.name}] n=${m.samples} min=${m.minMs.toFixed(2)}ms avg=${m.avgMs.toFixed(2)}ms ` +
      `p50=${m.p50Ms.toFixed(2)}ms p95=${m.p95Ms.toFixed(2)}ms p99=${m.p99Ms.toFixed(2)}ms max=${m.maxMs.toFixed(2)}ms`
  );
}

async function createEncryptedAiaoRx(): Promise<AiaoRx> {
  const dbName = `bench-enc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const rx = new AiaoRx({
    dbName,
    context: { userId: 'bench' },
    entities: [EncryptedUser],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  rx.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' })).init();
  await rx.connect('pglite');
  return rx;
}

async function createPlainAiaoRx(): Promise<AiaoRx> {
  const dbName = `bench-plain-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const rx = new AiaoRx({
    dbName,
    context: { userId: 'bench' },
    entities: [Todo],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  rx.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' })).init();
  await rx.connect('pglite');
  return rx;
}

// ---------------------------------------------------------------------------
// Benchmark runners
// ---------------------------------------------------------------------------

async function benchEncryptedCreate(rx: AiaoRx): Promise<BenchMetric[]> {
  const adapter = (await rx.getAdapter('pglite')) as import('@aiao/rx-adapter-pglite').AiaoRxAdapterPGlite;
  await adapter.encryption.unlock({ passphrase: 'bench-passphrase-2024' });

  const samples: number[] = [];
  for (let i = 0; i < WARMUP + SAMPLES; i++) {
    const start = performance.now();
    const user = new EncryptedUser();
    user.name = `User ${i}`;
    user.creditCardInfo = '4111-1111-1111-1111';
    user.apiSecret = `secret-${i}`;
    user.loginCount = i;
    user.active = true;
    user.lastSeenAt = new Date();
    user.metadata = { role: 'bench', idx: i };
    await rx.entityManager.save(user);
    const elapsed = performance.now() - start;
    if (i >= WARMUP) samples.push(elapsed);
  }

  return [summarise('encrypted:create', samples)];
}

async function benchEncryptedFind(rx: AiaoRx): Promise<BenchMetric[]> {
  const repo = rx.entityManager.getRepository(EncryptedUser);
  const samples: number[] = [];
  for (let i = 0; i < WARMUP + SAMPLES; i++) {
    const start = performance.now();
    await firstValueFrom(repo.findAll(ALL_QUERY));
    const elapsed = performance.now() - start;
    if (i >= WARMUP) samples.push(elapsed);
  }

  return [summarise('encrypted:find', samples)];
}

async function benchEncryptedBatch(rx: AiaoRx): Promise<BenchMetric[]> {
  const BATCH = 200; // 200 rows with 4 encrypted columns each = 800 encrypted cells

  const samples: number[] = [];
  for (let iter = 0; iter < WARMUP + SAMPLES; iter++) {
    const users = Array.from({ length: BATCH }, (_, i) => {
      const user = new EncryptedUser();
      user.name = `User ${i}`;
      user.creditCardInfo = '4111-1111-1111-1111';
      user.apiSecret = `secret-${i}`;
      user.loginCount = i;
      user.active = true;
      user.lastSeenAt = new Date();
      user.metadata = { role: 'bench', idx: i };
      return user;
    });
    const start = performance.now();
    for (const u of users) {
      await rx.entityManager.save(u);
    }
    const elapsed = performance.now() - start;
    if (iter >= WARMUP) samples.push(elapsed);
  }

  return [summarise(`encrypted:batch-${BATCH}`, samples)];
}

async function benchUnencryptedCreate(rx: AiaoRx): Promise<BenchMetric[]> {
  const samples: number[] = [];
  for (let i = 0; i < WARMUP + SAMPLES; i++) {
    const start = performance.now();
    const todo = new Todo();
    todo.title = `Task ${i}`;
    todo.completed = false;
    await rx.entityManager.save(todo);
    const elapsed = performance.now() - start;
    if (i >= WARMUP) samples.push(elapsed);
  }

  return [summarise('plain:create', samples)];
}

async function benchUnencryptedFind(rx: AiaoRx): Promise<BenchMetric[]> {
  const repo = rx.entityManager.getRepository(Todo);
  const samples: number[] = [];
  for (let i = 0; i < WARMUP + SAMPLES; i++) {
    const start = performance.now();
    await firstValueFrom(repo.findAll(ALL_QUERY));
    const elapsed = performance.now() - start;
    if (i >= WARMUP) samples.push(elapsed);
  }

  return [summarise('plain:find', samples)];
}

async function benchUnencryptedBatch(rx: AiaoRx): Promise<BenchMetric[]> {
  const BATCH = 200;

  const samples: number[] = [];
  for (let iter = 0; iter < WARMUP + SAMPLES; iter++) {
    const todos = Array.from({ length: BATCH }, (_, i) => {
      const todo = new Todo();
      todo.title = `Task ${i}`;
      todo.completed = false;
      return todo;
    });
    const start = performance.now();
    for (const t of todos) {
      await rx.entityManager.save(t);
    }
    const elapsed = performance.now() - start;
    if (iter >= WARMUP) samples.push(elapsed);
  }

  return [summarise(`plain:batch-${BATCH}`, samples)];
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function runEncryptionBenchmark(): Promise<EncryptionBenchReport> {
  console.log('[bench:encryption] Starting encryption benchmark (PGlite/memory)...\n');

  const encAiaoRx = await createEncryptedAiaoRx();
  const plainAiaoRx = await createPlainAiaoRx();

  console.log('[bench:encryption] Running encrypted benchmarks...');
  const encCreate = await benchEncryptedCreate(encAiaoRx);
  const encFind = await benchEncryptedFind(encAiaoRx);
  const encBatch = await benchEncryptedBatch(encAiaoRx);

  console.log('[bench:encryption] Running plain (unencrypted) benchmarks...');
  const plainCreate = await benchUnencryptedCreate(plainAiaoRx);
  const plainFind = await benchUnencryptedFind(plainAiaoRx);
  const plainBatch = await benchUnencryptedBatch(plainAiaoRx);

  await encAiaoRx.disconnectAll();
  await plainAiaoRx.disconnectAll();

  const section: EncryptionBenchSection = {
    adapter: 'pglite',
    vfs: 'memory',
    encrypted: [...encCreate, ...encFind, ...encBatch],
    unencrypted: [...plainCreate, ...plainFind, ...plainBatch]
  };

  console.log('\n[bench:encryption] === Results ===');
  console.log('  Encrypted:');
  for (const m of section.encrypted) print(m);
  console.log('  Unencrypted:');
  for (const m of section.unencrypted) print(m);

  const report: EncryptionBenchReport = {
    ts: new Date().toISOString(),
    version: '1.0.0',
    sections: [section]
  };

  return report;
}

async function archiveReport(report: EncryptionBenchReport): Promise<void> {
  const reportsDir = resolve(__dirname, 'reports');
  await mkdir(reportsDir, { recursive: true });
  const filename = `encryption-${report.ts.replace(/[:.]/g, '-')}.json`;
  const outPath = resolve(reportsDir, filename);
  await writeFile(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`\n[bench:encryption] Report archived → ${outPath}`);
}

const report = await runEncryptionBenchmark();
await archiveReport(report);
