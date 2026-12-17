import assert from 'node:assert/strict';
import test from 'node:test';
import { auditLegacyNames, globToRegExp } from './legacy-names.mjs';

const ledger = {
  frozen: [
    {
      pattern: '__rxdb_change_id__',
      mustExistIn: 'src/codec.ts',
      reason: '落盘前缀'
    }
  ],
  exemptPaths: ['**/evidence/**', 'CHANGELOG.md', 'docs/migration/*.md'],
  legacyModules: ['src/legacy-system-names.ts'],
  exemptLinePatterns: ['.*rxdb\\.info.*', '@aiao/rxdb[a-z0-9-]*']
};

const run = files => auditLegacyNames(new Map(Object.entries(files)), ledger);

test('globToRegExp: ** 跨目录、* 只在单层内', () => {
  assert.ok(globToRegExp('**/evidence/**').test('apps/x/evidence/a.txt'));
  assert.ok(globToRegExp('**/evidence/**').test('evidence/a.txt'));
  assert.ok(globToRegExp('docs/migration/*.md').test('docs/migration/a.md'));
  assert.ok(!globToRegExp('docs/migration/*.md').test('docs/migration/deep/a.md'));
  assert.ok(!globToRegExp('CHANGELOG.md').test('xCHANGELOG.md'));
});

test('没有旧名时通过', () => {
  const { violations, missingFrozen } = run({
    'src/codec.ts': "export const PREFIX = '__rxdb_change_id__:';",
    'src/a.ts': 'const rx = 1;'
  });
  assert.deepEqual(violations, []);
  assert.deepEqual(missingFrozen, []);
});

test('未登记的旧名报违规，带文件与行号', () => {
  const { violations } = run({
    'src/codec.ts': "export const PREFIX = '__rxdb_change_id__:';",
    'src/a.ts': 'ok\nconst t = "rxdb_change";\n'
  });
  assert.equal(violations.length, 1);
  assert.equal(violations[0].file, 'src/a.ts');
  assert.equal(violations[0].line, 2);
});

test('冻结值、整文件豁免、迁移模块与行模式都放行', () => {
  const { violations } = run({
    'src/codec.ts': "export const PREFIX = '__rxdb_change_id__:';",
    'a/evidence/log.txt': 'rxdb rxdb rxdb',
    'CHANGELOG.md': '- rxdb_change',
    'docs/migration/rename.md': '`rxdb_change` → `rx_change`',
    'src/legacy-system-names.ts': "export const OLD = 'rxdb_change';",
    'README.md': '感谢 [RxDB](https://rxdb.info) 与 @aiao/rxdb-adapter-pglite'
  });
  assert.deepEqual(violations, []);
});

test('冻结值被改掉或所在文件消失时报 missingFrozen', () => {
  assert.equal(run({ 'src/codec.ts': "export const PREFIX = '__rx_change_id__:';" }).missingFrozen.length, 1);
  assert.equal(run({}).missingFrozen.length, 1);
});

test('冻结值只豁免它自己：同一行里的别的旧名仍然违规', () => {
  const { violations } = run({
    'src/codec.ts': "export const PREFIX = '__rxdb_change_id__:';",
    'src/b.ts': "const a = '__rxdb_change_id__:' + 'rxdb_branch';"
  });
  assert.equal(violations.length, 1);
  assert.equal(violations[0].file, 'src/b.ts');
});
