import type { ProtectionLevel } from '../protection.js';
import type { SchemaRegistration } from './repository.js';

/**
 * 部署命令行（`bootstrap.ts`）的任务：按安装清单安装（平台的日志同步 SQL 与产品迁移，ADMIN-US-281）、只做安装集核对、
 * 设置专用角色口令、归档审计、数据模式的演练与登记（ADMIN-US-246），或初始化一个团队工作区（连同平台团队上 Admin 的成员规则，
 * ADMIN-US-290 阶段 M）。
 */
export type BootstrapTask =
  | 'install'
  | 'verify-install'
  | 'service-password'
  | 'archive-audit'
  | 'schema-dry-run'
  | 'schema-register'
  | 'set-quota'
  | 'initialize';

/**
 * 解析初始化的初始主干保护（环境变量 `ADMIN_INITIAL_PROTECTION`，ADMIN-US-243 AC#14）：不给或给空串时为 undefined，由引擎取缺省的
 * 需要审核；只接受 `none`（无需审核）与 `review`（需要审核）。多级审批没有规范形态，初始化之后由管理员在「主干保护」页配置。
 * 其余取值直接报错（在连接数据库之前），不能让拼错的取值静默落成缺省档。错误只写到终端，不经 HTTP 返回。
 *
 * @param value - 环境变量的取值
 * @returns 初始档；没有指定时为 undefined
 */
export function initialProtection(value: string | undefined): Exclude<ProtectionLevel, 'staged'> | undefined {
  if (value === undefined || value === '') return undefined;
  if (value === 'none' || value === 'review') return value;
  throw new Error(`ADMIN_INITIAL_PROTECTION must be none or review, got: ${value}`);
}

const flags: Readonly<Record<string, Exclude<BootstrapTask, 'initialize'>>> = {
  '--install': 'install',
  '--verify-install': 'verify-install',
  '--service-password': 'service-password',
  '--archive-audit': 'archive-audit',
  '--schema-dry-run': 'schema-dry-run',
  '--schema-register': 'schema-register',
  '--set-quota': 'set-quota'
};

/**
 * 解析部署命令行的参数（不含 node 与脚本路径）：至多一个任务旗标，不带参数即初始化工作区。
 * 未知参数（含拼错的旗标）或同时给出两个任务旗标都直接抛错：三个分支的副作用完全不同，初始化会真实写入团队工作区，
 * 不能让拼错的旗标静默落入它，也不能让多给的旗标按先后被悄悄忽略。错误只写到终端，不经 HTTP 返回。
 */
export function bootstrapTask(args: readonly string[]): BootstrapTask {
  const unknown = args.filter(arg => !Object.hasOwn(flags, arg));
  if (unknown.length) throw new Error(`Unknown bootstrap arguments: ${unknown.join(' ')}`);
  const tasks = [...new Set(args.map(arg => flags[arg]))];
  if (tasks.length > 1) throw new Error(`Choose one bootstrap task, got: ${args.join(' ')}`);
  return tasks[0] ?? 'initialize';
}

/**
 * 数据模式演练与登记（`--schema-dry-run` / `--schema-register`，ADMIN-US-246 AC#3、AC#4）的退出状态：不能升级时为 1，发布流水线
 * 停在这一步；会升级、已升级与已是最新时为 0。编号相同而内容不同时登记直接抛错，由命令行的出错路径以非零退出。
 *
 * @param report - 演练或登记的报告
 * @returns 进程的退出状态
 */
export function schemaExitCode(report: Pick<SchemaRegistration, 'status'>): 0 | 1 {
  return report.status === 'rejected' ? 1 : 0;
}
