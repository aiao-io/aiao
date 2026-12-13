import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { migrationManifest } from './lib/stack.mjs';

const policyBoundary = '\n-- realtime.messages 上的策略\n';
const dumpHeader =
  /^--\n-- PostgreSQL database dump\n--\n\n\\restrict ([a-zA-Z0-9]+)\n\n-- Dumped from database version [^\n]+\n-- Dumped by pg_dump version [^\n]+\n/;

/** 将产品的 schema 和 Realtime 策略合成 migration-check 的结构导出。 */
export function productSchemaFromDumps(schemas, messages) {
  const policies = messages
    .split(/\n(?=--)/)
    .filter(block => /CREATE POLICY/.test(block))
    .join('\n');
  return `${schemas}${policyBoundary}${policies}\n`;
}

/** 只去除 pg_dump 的版本头和临时标记，保留 DDL、所有者、授权与策略。 */
function definitions(sql) {
  const header = dumpHeader.exec(sql);
  const policiesAt = sql.lastIndexOf(policyBoundary);
  if (!header || policiesAt < header[0].length) throw new Error('产品结构的导出格式不正确');
  const footer = new RegExp(`\n--\n-- PostgreSQL database dump complete\n--\n\n\\\\unrestrict ${header[1]}\n*$`);
  const dump = sql.slice(header[0].length, policiesAt);
  if (!footer.test(dump)) throw new Error('产品结构的导出格式不正确');
  return dump.replace(footer, '') + sql.slice(policiesAt);
}

/** 按当前迁移清单核验 CI 基线，再比对 staging 两次迁移后的结构。 */
export function checkMigrationSchemas({ baseline, receipt, migrations, first, second }) {
  if (
    receipt.kind !== 'migration-check' ||
    receipt.secondRun !== 'ok' ||
    receipt.checks?.secondRunSucceeded !== true ||
    receipt.checks?.productDumpIdentical !== true
  )
    throw new Error('缺少通过的结构基线验收');
  if (
    !Array.isArray(receipt.migrations) ||
    receipt.migrations.length !== migrations.length ||
    migrations.some(
      ({ name, sha256 }, i) => receipt.migrations[i]?.name !== name || receipt.migrations[i]?.sha256 !== sha256
    )
  )
    throw new Error('结构基线与当前迁移清单不一致');
  const digest = createHash('sha256').update(baseline, 'utf8').digest('hex');
  if (receipt.dumps?.product?.sha256 !== digest) throw new Error('结构基线文件的 SHA-256 不匹配');
  const initial = definitions(first);
  return {
    secondMatchesFirst: definitions(second) === initial,
    firstMatchesBaseline: initial === definitions(baseline)
  };
}

const read = file => readFile(file, 'utf8');

async function readProductSchema(directory) {
  const [schemas, messages] = await Promise.all([
    read(path.join(directory, 'schemas.sql')),
    read(path.join(directory, 'realtime.sql'))
  ]);
  return productSchemaFromDumps(schemas, messages);
}

async function main(args) {
  if (args.length !== 3) throw new Error('参数依次为基线目录、第一次迁移的导出目录、第二次迁移的导出目录');
  const [directory, firstDir, secondDir] = args;
  const [baseline, receipt, migrations, first, second] = await Promise.all([
    read(path.join(directory, 'ac1-product-schema.sql')),
    read(path.join(directory, 'ac1-migration-check.json')).then(JSON.parse),
    migrationManifest(),
    readProductSchema(firstDir),
    readProductSchema(secondDir)
  ]);
  const checks = checkMigrationSchemas({ baseline, receipt, migrations, first, second });
  console.info(JSON.stringify({ checks }, null, 2));
  if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
}

if (import.meta.main) await main(process.argv.slice(2));
