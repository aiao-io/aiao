import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { InstallBaseline, InstallSnapshot } from './install-check.js';
import type { InstallMode } from './install.js';
import { readMigrations, type Migration } from './migrate.js';
import { AmbiguousSqlError, topLevelStatements, transactionFrameProblem } from './sql-statements.js';

/**
 * 应用目录：独占一个库安装时，应用把自己的迁移与安装基线交给协作包一起装、一起核对。
 *
 * - `migrations/*.sql`：排在协作包的全部迁移之后，按文件名的次序执行，每次安装都从头执行一遍，所以要能重复执行。每个文件恰好一个事务，提交
 *   之前跑一次 {@link applicationReadCheck}；
 * - `install-baseline.json`：应用自己多出来的对象（{@link ApplicationBaseline}），由 `generateApplicationBaseline()` 生成。
 *
 * 这里的判定都不碰库：目录有问题时，安装在执行任何 SQL 之前就停下。
 */

/**
 * 应用可以换掉的平台函数：调用者能读哪些分区、能不能看一行的变更历史。平台脚本重跑会把它们换回默认，安装按应用基线里的 `overrides` 在
 * 同一个事务里换回来。授权函数 `rx_caller_grants()` 归协作包，应用不能换。
 */
export const applicationOverrides: readonly string[] = Object.freeze([
  'rx_caller_buckets()',
  'rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb)'
]);

/** 应用基线的各节。角色与成员命令的守卫归协作包，不在里面。 */
const applicationSections = Object.freeze([
  'functions',
  'relations',
  'triggers',
  'policies',
  'overrides',
  'registrations'
] as const);
/** 归协作包、应用基线里不能有的两节。 */
const packageSections = Object.freeze(['roles', 'memberGuards'] as const);

/** 应用自己那部分安装基线：只有应用新增的条目，加上它换掉的平台函数（{@link applicationOverrides}）的定义摘要。 */
export interface ApplicationBaseline extends Pick<InstallSnapshot, (typeof applicationSections)[number]> {
  $comment?: string;
}

/** 读好的应用目录。 */
export interface InstallApplication {
  /** 应用目录。 */
  readonly directory: string;
  /** 应用的迁移，按执行的次序。 */
  readonly migrations: readonly Migration[];
  readonly baseline: ApplicationBaseline;
}

/** 应用目录里基线的位置。 */
export const applicationBaselineFile = (directory: string): string => path.join(directory, 'install-baseline.json');

/**
 * 应用的每份迁移在 `COMMIT` 之前要有的一段：列出读了成员数据却不核对邮箱验证的函数与视图，有就让这个文件回滚。与协作包迁移
 * `202612200290_team_storage.sql` 末尾的那一段相同，只有提示的文字不同。写在文件里而不是由安装补上：手工重跑一个文件时照样核对。
 *
 * @remarks
 * 放在最后才有用：`202612130280` 每次安装都核对库里已有的函数，有遗漏的函数一旦留在库里，修好它的那次安装会先被挡住。
 */
export const applicationReadCheck = `DO $$
DECLARE
  v_paths text;
BEGIN
  SELECT pg_catalog.string_agg(path, ', ') FROM admin_private.unverified_read_paths() AS path INTO v_paths;
  IF v_paths IS NOT NULL THEN
    RAISE EXCEPTION 'read checks without email verification: %', v_paths
      USING ERRCODE = '55000', HINT = 'Decide in a function with admin_private.can_read(), in a view or policy with admin_private.caller_can_read() plus admin_private.caller_verified(), or call admin_private.caller_verified() in the condition';
  END IF;
END $$`;

/** 只比内容：缩进与换行不算。 */
const collapse = (sql: string) => sql.replace(/\s+/g, ' ');

/** 一份应用迁移的写法不对在哪里；没有问题时为 null。 */
function migrationProblem({ sql }: Migration): string | null {
  try {
    const statements = topLevelStatements(sql);
    const frame = transactionFrameProblem(statements);
    if (frame) return `must be exactly one transaction, BEGIN; first and COMMIT; last (${frame})`;
    return collapse(statements.at(-2)?.text ?? '') === collapse(applicationReadCheck) ?
        null
      : 'does not end with the read check';
  } catch (error) {
    if (error instanceof AmbiguousSqlError) return error.message;
    throw error;
  }
}

/**
 * 读应用的迁移并核对写法：每个文件恰好一个事务，`COMMIT` 前面是 {@link applicationReadCheck}。
 *
 * @param directory - 应用目录
 * @returns 迁移，按执行的次序
 * @throws Error 没有迁移，或哪个文件写法不对
 */
export async function readApplicationMigrations(directory: string): Promise<Migration[]> {
  const folder = path.join(directory, 'migrations');
  let migrations: Migration[];
  try {
    migrations = await readMigrations(folder);
  } catch (error) {
    throw new Error(`Cannot read the application migrations in ${folder}`, { cause: error });
  }
  if (!migrations.length) throw new Error(`The application directory ${folder} has no .sql file`);
  const problems = migrations.flatMap(migration => {
    const problem = migrationProblem(migration);
    return problem ? [`${migration.name} ${problem}`] : [];
  });
  if (problems.length)
    throw new Error(
      `The application migrations in ${folder} were refused before any SQL ran: ${problems.join('; ')}. Put this statement right before COMMIT; in every file, so that a function reading member data without checking email verification is never committed:\n${applicationReadCheck};`
    );
  return migrations;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 应用基线的形状不对在哪里，逐条列出。 */
function baselineProblems(baseline: Record<string, unknown>): string[] {
  const known: readonly string[] = ['$comment', ...applicationSections, ...packageSections];
  return [
    ...applicationSections.filter(name => !isRecord(baseline[name])).map(name => `missing section ${name}`),
    ...Object.keys(baseline).flatMap(name => (known.includes(name) ? [] : [`unknown section ${name}`])),
    ...packageSections.flatMap(name => {
      if (!Object.hasOwn(baseline, name)) return [];
      const keys = isRecord(baseline[name]) ? Object.keys(baseline[name]) : [];
      return keys.length ? keys.map(key => `${name} ${key}`) : [name];
    })
  ];
}

/** 读应用基线并核对形状。 */
async function readApplicationBaseline(directory: string): Promise<ApplicationBaseline> {
  const file = applicationBaselineFile(directory);
  let baseline: unknown;
  try {
    baseline = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    throw new Error(
      `Cannot read the application baseline ${file}: generate it on an empty database with rx-admin-collaboration --application-baseline`,
      { cause: error }
    );
  }
  if (!isRecord(baseline)) throw new Error(`The application baseline ${file} must be a JSON object`);
  const problems = baselineProblems(baseline);
  if (problems.length)
    throw new Error(
      `The application baseline ${file} was refused before any SQL ran: ${problems.join('; ')}. It holds the sections ${applicationSections.join(', ')}; roles and member guards belong to the collaboration package`
    );
  return baseline as unknown as ApplicationBaseline;
}

/**
 * 读一个应用目录：迁移与基线都要在、写法都对。
 *
 * @param directory - 应用目录
 * @returns 读好的迁移与基线
 * @throws Error 缺了哪个文件，或哪个文件写法不对
 */
export async function readApplication(directory: string): Promise<InstallApplication> {
  return {
    directory,
    migrations: await readApplicationMigrations(directory),
    baseline: await readApplicationBaseline(directory)
  };
}

/**
 * 协作包的基线加上应用的那一份。应用只能新增条目；唯一的例外是 {@link applicationOverrides} 两个平台函数的定义摘要，应用换掉了就以应用的
 * 为准。
 *
 * @param own - 协作包自己的基线
 * @param application - 应用的那一份
 * @returns 合起来的基线，安装与核对都用它
 * @throws Error 应用改写了协作包的条目，逐条列出
 */
export function mergeApplicationBaseline(own: InstallBaseline, application: ApplicationBaseline): InstallBaseline {
  const clashes = applicationSections.flatMap(section =>
    Object.keys(application[section])
      .filter(key => (section === 'overrides' ? !applicationOverrides.includes(key) : Object.hasOwn(own[section], key)))
      .map(key => `${section} ${key}`)
  );
  if (clashes.length)
    throw new Error(
      `The application baseline redefines entries of the collaboration package: ${clashes.join('; ')}. An application may only add entries; the only platform functions it may replace are ${applicationOverrides.join(' and ')}. No SQL was run`
    );
  const merged = { ...own };
  for (const section of applicationSections)
    Object.assign(merged, { [section]: { ...own[section], ...application[section] } });
  return merged;
}

/**
 * 应用目录只用于独占一个库的安装。宿主模式下应用自己跑自己的迁移，协作包装在它们前面。
 *
 * @param mode - 安装方式
 * @param application - 应用目录
 * @throws Error 宿主模式给了应用目录
 */
export function requireOwnDatabase(mode: InstallMode | undefined, application: string | undefined): void {
  if (mode !== 'host' || application === undefined) return;
  throw new Error(
    `An application directory (${application}) only works for a database installed in standalone mode: in host mode the host application runs its own migrations after this install, so leave out ADMIN_INSTALL_APPLICATION (option application). Nothing was run`
  );
}
