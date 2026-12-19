/**
 * US-334 扩展的类型约束（由 `rx-plugin-team:typecheck` 检查，运行时只确认这些函数存在）：
 * - 数据库交出的应用存储与扩展要的必须是同一种；
 * - 内存库的应用存储不是 void 时必须给扩展；
 * - 钩子拿到的平台读法里没有加锁与写入的方法；
 * - 只给提交交换存储（{@link TeamCommitDatabase}）时上传不收扩展。
 */
import { expectTypeOf } from 'vitest';
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import { teamCommitHandler } from '../server/commit-handler.js';
import type { TeamCommitDatabase } from '../server/commit-store.js';
import type { TeamHookReads, TeamServerExtension } from '../server/extension.js';
import type { TeamPullDatabase } from '../server/pull-store.js';
import { memoryTeamServer } from '../testing/index.js';
import { MemoryTeamDatabase, type MemoryTeamExtension } from '../testing/memory-team-database.js';
import { acme, rootCommit, uploadBody } from './commit-fixtures.js';

interface AppTx {
  readonly tasks: readonly string[];
}
interface OtherTx {
  readonly orders: number;
}
interface AppState {
  tasks: string[];
}

const verifier = { verify: async (token: string) => ({ sub: token }) };
const appExtension: TeamServerExtension<AppTx> = { beforeUpload: async context => void context.app.tasks };
const otherExtension: TeamServerExtension<OtherTx> = { beforeUpload: async context => void context.app.orders };
const memoryApp: MemoryTeamExtension<AppTx, AppState> = { state: { tasks: [] }, attach: draft => draft };

/** 只做类型检查的调用：从不执行。 */
function typeOnly(database: TeamPullDatabase<AppTx>, commits: TeamCommitDatabase): void {
  teamCommitHandler({ database, extension: appExtension, verifier, origins: [] });
  // @ts-expect-error 数据库交出的应用存储与扩展要的不是同一种
  teamCommitHandler({ database, extension: otherExtension, verifier, origins: [] });
  // @ts-expect-error 没有应用存储的数据库配不上要应用存储的扩展
  teamCommitHandler({ database: {} as TeamPullDatabase, extension: appExtension, verifier, origins: [] });
  const command = parseTeamCommitUpload(acme, uploadBody('main', null, [rootCommit()]));
  void uploadTeamCommits(database, 'u', command, { extension: appExtension });
  void uploadTeamCommits(commits, 'u', command);
  // @ts-expect-error 提交交换的存储没有钩子要的平台读法，不收扩展
  void uploadTeamCommits(commits, 'u', command, { extension: appExtension });
  // @ts-expect-error 应用存储不是 void 时内存库必须给扩展
  void new MemoryTeamDatabase<AppTx, AppState>();
  // @ts-expect-error 不装扩展的内存库不收扩展
  void new MemoryTeamDatabase<void>({ extension: memoryApp });
  void memoryTeamServer({
    database: new MemoryTeamDatabase<AppTx, AppState>({ extension: memoryApp }),
    extension: appExtension
  });
  // @ts-expect-error 应用存储不是 void 时内存命令入口要给对应的内存库
  void memoryTeamServer<AppTx, AppState>({ extension: appExtension });
}

describe('扩展的类型约束', () => {
  it('钩子的平台读法只读：没有加锁、写入与通知', () => {
    expectTypeOf<TeamHookReads>().not.toHaveProperty('lockRef');
    expectTypeOf<TeamHookReads>().not.toHaveProperty('lockTeam');
    expectTypeOf<TeamHookReads>().not.toHaveProperty('lockRoot');
    expectTypeOf<TeamHookReads>().not.toHaveProperty('canWrite');
    expectTypeOf<TeamHookReads>().not.toHaveProperty('writeRecords');
    expectTypeOf<TeamHookReads>().not.toHaveProperty('announce');
    expectTypeOf<TeamHookReads['readPull']>().parameters.toEqualTypeOf<
      [partition: { readonly teamId: string; readonly appId: string }, pullId: string]
    >();
    expectTypeOf(
      new MemoryTeamDatabase<AppTx, AppState>({ extension: memoryApp }).state.extension
    ).toEqualTypeOf<AppState>();
    expect(typeOnly).toBeTypeOf('function');
  });
});
