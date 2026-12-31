import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { REFERENCE_SQL, releasedSql, sqlFile } from './supabase-change-log.testkit.mjs';

// 旧库升级、退回的用例（supabase-change-log-rebuild*.spec.mjs、supabase-rename-upgrade.spec.mjs）共用的底子：
// 旧库装的是发布标签里的参考 SQL；升级与退回照 docker/README.md 写的次序，在一个事务里跑完。

/**
 * 改名 codemod 的逆运算：把新名写成的参考 SQL 换回 0.0.30 改名之前的旧名，用来造「旧名库」（模拟改名前部署的服务端）。
 * 与 aiao-media 仓库（github.com/aiao-io/aiao-media，已迁出本仓）的 scripts/supabase/legacy-system-names.mjs 同一组规则。
 */
const legacyRules = [
  [/(?<![A-Za-z0-9_$])rx_(?=[a-z])/g, 'rxdb_'],
  [/(?<=[A-Za-z0-9])_rx_(?=[a-z])/g, '_rxdb_'],
  [/(?<![A-Za-z0-9_$])rx\.(?=(?:sync_enabled|captured_deletes|insert_changes|transaction_id|branch_id)\b)/g, 'rxdb.'],
  [/(?<=['"])rx:/g, 'rxdb:'],
  [/(['"])rx\1/g, '$1rxdb$1']
];
export const legacy = sql =>
  legacyRules.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), sql);

const protocolSection =
  /\n-- 参考 SQL 的协议版本[\s\S]*?GRANT EXECUTE ON FUNCTION public\.rx_server_protocol\(\) TO anon, authenticated;\n/;

/** 改名之前的 04 没有协议函数（它随改名一起加进来）：造旧库时去掉这一段，免得旧库里多出一个 rxdb_server_protocol() */
export const withoutProtocol = utilsFunctions => {
  assert.match(utilsFunctions, protocolSection, '04 里找不到 rx_server_protocol() 那一段，造旧库的夹具要跟着改');
  return utilsFunctions.replace(protocolSection, '\n');
};

/** 部署方自己的覆盖：登录用户进得了这几个分区 */
export const bucketAccess = `
  CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ SELECT ARRAY['public', 'team:east', 'team:west']::text[] $$;
`;

/** 登记成有分区的表：这一行归哪个分区由数据库算 */
export const bucketed = (table, entity, bucket = `'team:east'`) => `
  ALTER TABLE public.${table} ADD rx_bucket text GENERATED ALWAYS AS (${bucket}) STORED;
  SELECT public.rx_enable_sync_for_table('${table}', 'public', '${entity}');
`;

/** 停着同步触发器写几行：这些改动没有日志 */
export const quietly = (server, table, sql) =>
  server.db.exec(
    `ALTER TABLE public.${table} DISABLE TRIGGER rx_sync_trigger; ${sql}; ALTER TABLE public.${table} ENABLE TRIGGER rx_sync_trigger;`
  );

/** 某个已发布版本的全套参考 SQL，给 `createServer({ platform })`；没有那个标签（浅克隆）时是 null，用例写明原因跳过 */
export const releasedPlatform = tag => releasedSql(tag, REFERENCE_SQL);

/**
 * 升级命令要跑的脚本，按次序
 *
 * @param {object} [options]
 * @param {string} [options.overrides] 部署方自己的覆盖
 * @param {string} [options.completion] 照应用的实体定义生成的补齐脚本
 * @param {boolean} [options.renamed] 表名还是 rxdb_* 的库，开头多一份改名脚本
 * @param {boolean} [options.rebuild] false 时漏掉重做日志的那一份
 */
export const upgradeScripts = async ({ overrides = '', completion = '', renamed = false, rebuild = true } = {}) => [
  ...(renamed ? [await sqlFile('production/rx-rename-upgrade.sql')] : []),
  await sqlFile('production/rx-sync-access-upgrade.sql'),
  await sqlFile('02-rx-sync-functions.sql'),
  await sqlFile('04-rx-utils-functions.sql'),
  overrides,
  completion,
  ...(rebuild ? [await sqlFile('production/rx-change-log-rebuild.sql')] : []),
  await sqlFile('production/rx-change-grants.sql')
];

/** 照 packages/supabase-sql/src/entity-tables.spec.ts 里那几个实体生成的补齐脚本，由那边的用例保证一字不差 */
export const completion = await readFile(new URL('./__fixtures__/upgrade-entity-tables.sql', import.meta.url), 'utf8');

/**
 * 同一份补齐脚本，声明换成给的这几张表
 *
 * @param {Record<string, { entity: string, columns: [name: string, type: string, rules?: object][] }>} tables 表名 → 实体名与主键以外的列；
 *   `rules` 照生成的写法：`{ required: true, default: 3 }`
 */
export const completionOf = tables => {
  const declared = Object.entries(tables).map(([table, { entity, columns }]) => ({
    schema: 'public',
    table,
    entity,
    columns: [['id', 'uuid'], ...columns]
  }));
  const list = /(?<=\$tables\$)\[[\s\S]*\](?=\$tables\$)/;
  assert.match(completion, list, '补齐脚本里找不到声明的表，这里要跟着改');
  return completion.replace(list, () => JSON.stringify(declared));
};

/** 退回命令要跑的脚本，按次序；`platform` 是旧版的全套参考 SQL */
export const downgradeScripts = async (platform, { overrides = '' } = {}) => {
  const [, syncFunctions, utilsFunctions, grants] = platform;
  return [syncFunctions, utilsFunctions, overrides, await sqlFile('production/rx-change-log-downgrade.sql'), grants];
};

const perform = async (db, scripts, settings, finish) => {
  const notices = [];
  const onNotice = ({ severity, message }) => void notices.push(`${severity}: ${message}`);
  await db.exec('BEGIN');
  try {
    for (const setting of Object.entries(settings)) await db.query('SELECT set_config($1, $2, true)', setting);
    for (const sql of scripts) await db.exec(sql, { onNotice });
    return await finish(notices);
  } catch (error) {
    await db.exec('ROLLBACK');
    throw error;
  }
};

/**
 * 在一个事务里依次执行，交回其间的 NOTICE 与 WARNING；出错时整批退回，错误照抛
 *
 * @param {object} db 测试库
 * @param {string[]} scripts 依次执行的脚本
 * @param {Record<string, string>} [settings] 执行前的设置，即命令里的 `SET 名字 = 值`
 */
export const runBatch = (db, scripts, settings = {}) =>
  perform(db, scripts, settings, async notices => {
    await db.exec('COMMIT');
    return notices;
  });

/** 同上，但跑完不提交：交回 `look` 看到的（可以不给），然后整批退回 */
export const rehearse = (db, scripts, settings, look) =>
  perform(db, scripts, settings, async () => {
    const seen = await look?.();
    await db.exec('ROLLBACK');
    return seen;
  });

/** `runBatch` 交回的消息里，脚本自己说的那几句 */
export const announced = messages => messages.filter(line => line.includes(': rx: '));

/** 期待整批停下来，交回错误的消息与提示 */
export const refusal = async (db, scripts, settings) => {
  try {
    await runBatch(db, scripts, settings);
  } catch (error) {
    return `${error.message}\n${error.hint ?? ''}`;
  }
  return assert.fail('应当停下来，却跑完了');
};

/**
 * 库里的一切：每张表的内容，以及列、索引、触发器、策略、函数、权限的定义。
 * 升级断掉、再跑一遍之后要和之前一样。序列不看：用掉的号数据库本来就不还
 */
export const everything = async db => {
  const all = async sql => (await db.query(sql)).rows;
  const own = `IN (SELECT oid FROM pg_namespace WHERE nspname !~ '^(pg_|information_schema$)')`;
  const relations = await all(`
    SELECT oid::regclass::text AS name, relrowsecurity, relforcerowsecurity, relacl::text AS acl FROM pg_class
    WHERE relkind IN ('r', 'p', 'v', 'S') AND relnamespace ${own} ORDER BY 1`);
  const tables = await all(
    `SELECT oid::regclass::text AS name FROM pg_class WHERE relkind = 'r' AND relnamespace ${own} ORDER BY 1`
  );
  const content = {};
  for (const { name } of tables) {
    content[name] = await all(`SELECT to_jsonb(source.*)::text AS row FROM ${name} AS source ORDER BY 1`);
  }
  return {
    relations,
    content,
    columns: await all(`
      SELECT col.attrelid::regclass::text AS relation, col.attname, format_type(col.atttypid, col.atttypmod) AS type, col.attnotnull,
             col.attacl::text AS acl, pg_get_expr(held.adbin, held.adrelid) AS value
      FROM pg_attribute AS col LEFT JOIN pg_attrdef AS held ON held.adrelid = col.attrelid AND held.adnum = col.attnum
      WHERE col.attnum > 0 AND NOT col.attisdropped
        AND col.attrelid IN (SELECT oid FROM pg_class WHERE relkind IN ('r', 'p') AND relnamespace ${own}) ORDER BY 1, 2`),
    indexes: await all(`
      SELECT pg_get_indexdef(indexrelid) AS definition FROM pg_index
      WHERE indrelid IN (SELECT oid FROM pg_class WHERE relnamespace ${own}) ORDER BY 1`),
    triggers: await all(
      `SELECT pg_get_triggerdef(oid) AS definition, tgenabled FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1`
    ),
    policies: await all(`
      SELECT polrelid::regclass::text AS relation, polname, polpermissive, polroles::text AS roles, pg_get_expr(polqual, polrelid) AS reads,
             pg_get_expr(polwithcheck, polrelid) AS writes
      FROM pg_policy ORDER BY 1, 2`),
    functions: await all(`
      SELECT oid::regprocedure::text AS name, md5(pg_get_functiondef(oid)) AS definition, proacl::text AS acl FROM pg_proc
      WHERE prokind = 'f' AND pronamespace ${own} ORDER BY 1`)
  };
};

/** 每条日志的内容，去掉每次重做都不一样的编号与写入时间：同一个库重做两次，逐条相同 */
export const logContent = async db => {
  const { rows } = await db.query(
    `SELECT to_jsonb(log.*) - ARRAY['id', 'transactionId', 'updatedAt'] AS log FROM public.rx_change AS log ORDER BY id`
  );
  return rows.map(({ log }) => log);
};

/** 设备上的一张表跟服务端逐行相同；服务端多出来的列，设备不认识，不比 */
export const assertSynced = async (device, ...tables) => {
  for (const table of tables) {
    const [local, remote] = [await device.table(table), await device.server.table(table)];
    const names = device.columns(table);
    const known = Object.entries(remote).map(([id, row]) => [
      id,
      Object.fromEntries(names.map(name => [name, row[name]]))
    ]);
    assert.deepEqual(local, Object.fromEntries(known), `${device.schema} 的 ${table} 跟服务端不一样`);
  }
};

/** 按分区拉一张表从某条日志往后的变化，逐条照做；交回这次收到的日志 */
export const pullBucket = async (device, table, bucket, since) => {
  const { server } = device;
  const logs = await server.as(device.user, async tx => {
    const { rows } = await tx.query(
      `SELECT * FROM public.rx_pull_bucket_changes($1::integer, 10000, 'public', $2, $3, 'main') ORDER BY id`,
      [since, server.entities[table], bucket]
    );
    return rows;
  });
  for (const log of logs) await device.apply({ ...log, table });
  return logs;
};
