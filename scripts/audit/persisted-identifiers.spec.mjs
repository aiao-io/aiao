import assert from 'node:assert/strict';
import { test } from 'node:test';

import { auditRepository, auditTexts, validateManifest } from './persisted-identifiers.mjs';

const manifest = entries => ({ version: 1, baseline: 'v0.0.28', entries });

test('账本拒绝重复 id、非法级别和空锚点', () => {
  const errors = validateManifest(
    manifest([
      { id: 'same', level: 'A', state: 'pending', old: 'old', canonicalFiles: ['a.ts'] },
      { id: 'same', level: 'B', state: 'unknown', old: 'old', canonicalFiles: [] }
    ])
  );
  assert.ok(errors.some(error => error.includes('duplicates same')));
  assert.ok(errors.some(error => error.includes('level must be A, C or D')));
  assert.ok(errors.some(error => error.includes('state is invalid')));
  assert.ok(errors.some(error => error.includes('canonicalFiles must not be empty')));
});

test('账本要求旧值仍有代码锚点，并报告所有命中文件', () => {
  const result = auditTexts(
    manifest([
      {
        id: 'table',
        level: 'A',
        state: 'pending',
        old: 'rxdb_change',
        target: 'rx_change',
        canonicalFiles: ['change.ts']
      }
    ]),
    new Map([
      ['change.ts', "const table = 'rxdb_change';"],
      ['adapter.ts', "const table = 'rxdb_change';"],
      ['README.md', 'no match']
    ])
  );
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.report[0].matches, [
    { file: 'change.ts', count: 1 },
    { file: 'adapter.ts', count: 1 }
  ]);
});

test('迁移完成条目必须声明 target，但不再要求旧值存在', () => {
  const result = auditTexts(
    manifest([{ id: 'done', level: 'A', state: 'migrated', canonicalFiles: ['new.ts'] }]),
    new Map([['new.ts', "const table = 'rx_change';"]])
  );
  assert.ok(result.errors.some(error => error.includes('migrated entries must declare target')));
});

test('当前仓库的落盘标识符账本可执行', async () => {
  const result = await auditRepository();
  assert.deepEqual(result.errors, []);
  assert.equal(result.report.length, result.manifest.entries.length);
});
