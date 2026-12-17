import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { productRoot } from './lib/paths.mjs';
import { checkMigrationSchemas, productSchemaFromDumps } from './migration-schema-check.mjs';

const evidence = path.join(productRoot, 'deploy', 'evidence', 'local-preview-2026-12-07');
const [baseline, receipt] = await Promise.all([
  readFile(path.join(evidence, 'ac1-product-schema.sql'), 'utf8'),
  readFile(path.join(evidence, 'ac1-migration-check.json'), 'utf8').then(JSON.parse)
]);
const inputs = { baseline, receipt, migrations: receipt.migrations, first: baseline, second: baseline };

describe('托管迁移复验的结构比对（ADMIN-US-270 AC#3）', () => {
  it('本机预演和 staging 从同一份结构与 Realtime 转储得到字节相同的产品快照', () => {
    const [schemas, policies] = baseline.split('\n-- realtime.messages 上的策略\n');
    const unrelated = '--\n-- Name: messages; Type: TABLE\n--\n\nCREATE TABLE realtime.messages ();\n';
    assert.equal(productSchemaFromDumps(schemas, `${unrelated}\n${policies.slice(0, -1)}`), baseline);
  });

  it('CI 的实际结构快照可以比较，转储头的版本与临时标记改变后仍一致', () => {
    const independentlyExported = baseline
      .replace('-- Dumped from database version 17.6', '-- Dumped from database version 17.7')
      .replace('-- Dumped by pg_dump version 17.6', '-- Dumped by pg_dump version 17.7')
      .replace('\\restrict admintemplatemigrationcheck', '\\restrict TemporaryDumpKey')
      .replace('\\unrestrict admintemplatemigrationcheck', '\\unrestrict TemporaryDumpKey');
    assert.deepEqual(checkMigrationSchemas({ ...inputs, second: independentlyExported }), {
      secondMatchesFirst: true,
      firstMatchesBaseline: true
    });
  });

  it('两次迁移导出的实际策略不同，即使只有一处 Realtime 策略改变也失败', () => {
    const second = baseline.replace(
      'CREATE POLICY admin_collaboration_presence ON realtime.messages',
      'CREATE POLICY changed_presence ON realtime.messages'
    );
    assert.notEqual(second, baseline);
    assert.deepEqual(checkMigrationSchemas({ ...inputs, second }), {
      secondMatchesFirst: false,
      firstMatchesBaseline: true
    });
  });

  it('两次导出一致但都改变了 RLS 时，仍然与基线不同', () => {
    const changed = baseline.replace('ENABLE ROW LEVEL SECURITY;', 'DISABLE ROW LEVEL SECURITY;');
    assert.notEqual(changed, baseline);
    assert.deepEqual(checkMigrationSchemas({ ...inputs, first: changed, second: changed }), {
      secondMatchesFirst: true,
      firstMatchesBaseline: false
    });
  });

  it('拒绝内容改动过的结构快照和不属于当前迁移清单的基线', () => {
    assert.throws(() => checkMigrationSchemas({ ...inputs, baseline: `${baseline}\n` }), /SHA-256/);
    const migrations = receipt.migrations.map((entry, i) => (i === 0 ? { ...entry, sha256: '0'.repeat(64) } : entry));
    assert.throws(() => checkMigrationSchemas({ ...inputs, migrations }), /迁移清单/);
  });

  it('拒绝未经迁移复验的基线，即使 SQL 的摘要正确', () => {
    const invalidReceipt = {
      ...receipt,
      checks: { ...receipt.checks, secondRunSucceeded: false },
      dumps: { product: { sha256: createHash('sha256').update(baseline).digest('hex') } }
    };
    assert.throws(() => checkMigrationSchemas({ ...inputs, receipt: invalidReceipt }), /基线验收/);
  });

  it('拒绝缺少 Realtime 策略段的导出文件', () => {
    const second = baseline.split('\n-- realtime.messages 上的策略\n')[0];
    assert.throws(() => checkMigrationSchemas({ ...inputs, second }), /导出格式/);
  });
});
