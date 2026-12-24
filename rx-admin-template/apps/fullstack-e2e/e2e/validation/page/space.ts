/**
 * ADMIN-US-226 测试专用页的空间库：与三端应用同一份团队库配置（`teamDatabaseOptions()`，sqlite-wasm 主线程 + IndexedDB），
 * 经协作包的 `openTeamDatabase()` 打开；授权来源换成页内的桩客户端（只应答 `rx_caller_grants()`），不连云端。
 * 只在验证项目里由协作包的 `scripts/browser-server.mjs` 托管，不进三端产物。
 */
import { AiaoRx, type AiaoRxIdentity } from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import {
  computeCommitExchangeRecordFingerprint,
  parseCommitExchangeRecord,
  type CommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';
import type { SupabaseClient } from '@supabase/supabase-js';
import { diffRecords } from '../../../../../../packages/rx-collaboration/src/changes.js';
import {
  openTeamDatabase,
  teamDatabaseOptions,
  type TeamDatabase,
  type TeamScope
} from '../../../../../../packages/rx-collaboration/src/client/team-database.js';
import { assetEntities } from '../../../../../../packages/rx-collaboration/src/client/team-entities.testing.js';
import { teamAccessScope, type Records } from '../../../../../../packages/rx-collaboration/src/model.js';

/** 页内托管的 sqlite-wasm（异步构建，IndexedDB 文件系统要用它）。 */
const wasmUrl = new URL('./wa-sqlite-async.wasm', location.href).href;

/** 桩客户端用的访问令牌：适配器只读载荷里的 `role` 与 `sub`，不校验签名。 */
function token(subject: string): string {
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ role: 'authenticated', sub: subject })}.signature`;
}

/** 授权来源的桩客户端：只应答 `rx_caller_grants()`，交出这个团队应用的给定权限。 */
function grantsClient(scope: TeamScope, permissions: readonly string[]): SupabaseClient {
  return {
    supabaseUrl: 'https://team.test',
    rpc: async (name: string) =>
      name === 'rx_caller_grants' ?
        { data: [{ scope: teamAccessScope(scope), permissions: [...permissions] }], error: null, status: 200 }
      : { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}` }, status: 404 },
    from: (table: string) => {
      throw new Error(`unexpected table access: ${table}`);
    },
    channel: (topic: string) => {
      throw new Error(`unexpected channel: ${topic}`);
    },
    realtime: { setAuth: async () => undefined, accessTokenValue: token(scope.userId) }
  } as unknown as SupabaseClient;
}

/** {@link openSpace} 的可选项。 */
export interface SpaceOptions {
  /** history 之外再装的插件（V8 的搜索与活动索引），在连接之前装上。 */
  plugins?: (database: AiaoRx) => AiaoRx;
  /** 打开之前先把这份备份归档恢复进（空的）库里（V9）：适配器建好、连接之前恢复，与三端备份页的顺序相同。 */
  restore?: Blob;
}

/** 打开一个空间库；`prefix` 区分不同验证的库名（库名至多 41 字节，前缀要短）。 */
export async function openSpace(scope: TeamScope, prefix: string, options: SpaceOptions = {}): Promise<TeamDatabase> {
  const identity: AiaoRxIdentity = { scope: 'https://team.test', subject: scope.userId };
  const plugins = options.plugins ?? ((database: AiaoRx) => database);
  const factory = (teamScope: TeamScope, teamIdentity: AiaoRxIdentity) =>
    plugins(new AiaoRx(teamDatabaseOptions(prefix, teamScope, teamIdentity, assetEntities, 'sqlite-wasm')))
      .use(aiaoRxPluginHistory)
      .adapter('sqlite-wasm', async db => {
        const adapter = new AiaoRxAdapterSqlite(db, { vfs: 'idb', wasmUrl });
        if (options.restore) await adapter.restore(options.restore.stream());
        return adapter;
      });
  return openTeamDatabase(factory, scope, identity, {
    auth: grantsClient(scope, ['read', 'edit', 'comment', 'review', 'merge', 'manage']),
    online: true
  });
}

/** 工作树操作要带的凭据：当前分支、激活修订、头修订与工作树修订（与协作包的写法相同）。 */
export async function credentials(space: TeamDatabase) {
  const status = await space.tree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision
  };
}

/** 一个交换记录：普通提交（或根），全部单元共用提交 ID、不属于任何事务、来源 local，内容指纹由平台函数计算。 */
export function exchangeRecord(
  commitId: string,
  parent: string | null,
  authorId: string | null,
  message: string,
  before: Records,
  after: Records
): CommitExchangeRecord {
  const units = diffRecords(before, after, () => 'assets').map(change => ({
    ...change,
    unitId: commitId,
    transactionId: null,
    origin: 'local' as const
  }));
  const draft = {
    commitId,
    parentIds: parent === null ? [] : [parent],
    kind: parent === null ? ('baseline' as const) : ('normal' as const),
    message,
    authorId,
    createdAt: new Date().toISOString(),
    units
  };
  // 先写成服务端下发的 JSON 形态（createdAt 是 toISOString() 串），再按平台的解析函数还原成交换记录
  return parseCommitExchangeRecord({ ...draft, contentFingerprint: computeCommitExchangeRecordFingerprint(draft) });
}

/** 主干的模拟云端：维护记录全集与头，按需生成下一批版本（每个版本改几条资产的字段）。 */
export class Trunk {
  #sequence = 0;
  readonly records: Records = {};
  readonly assets: string[] = [];
  head: string | null = null;

  constructor(readonly authorId: string) {}

  /** 根与一个插入全部种子记录的版本：`categories` 个分类，其余是资产，共 `total` 条。 */
  seed(total: number, categories = 10): CommitExchangeRecord[] {
    const root = exchangeRecord(crypto.randomUUID(), null, null, '主干起点', {}, {});
    const now = new Date().toISOString();
    const system = { createdAt: now, updatedAt: now, createdBy: this.authorId, updatedBy: this.authorId };
    const next: Records = {};
    const categoryIds = Array.from({ length: categories }, () => crypto.randomUUID());
    categoryIds.forEach((id, index) => {
      next[id] = { entity: 'AssetCategory', fields: { ...system, name: `分类-${index}`, description: null } };
    });
    for (let index = 0; index < total - categories; index++) {
      const id = crypto.randomUUID();
      this.assets.push(id);
      next[id] = {
        entity: 'Asset',
        fields: {
          ...system,
          name: `资产-${index}`,
          status: '在用',
          purchasePrice: index,
          purchaseDate: null,
          categoryId: categoryIds[index % categories]
        }
      };
    }
    const base = exchangeRecord(crypto.randomUUID(), root.commitId, this.authorId, '种子', {}, next);
    Object.assign(this.records, next);
    this.head = base.commitId;
    return [root, base];
  }

  /** 接着头生成 `count` 个版本，每个版本改 `perVersion` 条资产的购入价。 */
  advance(count: number, perVersion: number): CommitExchangeRecord[] {
    const versions: CommitExchangeRecord[] = [];
    for (let index = 0; index < count; index++) {
      const before: Records = {};
      const after: Records = {};
      for (let change = 0; change < perVersion; change++) {
        const id = this.assets[(this.#sequence * perVersion + change) % this.assets.length];
        before[id] = structuredClone(this.records[id]);
        after[id] = {
          ...this.records[id],
          fields: { ...this.records[id].fields, purchasePrice: Number(this.records[id].fields['purchasePrice']) + 1 }
        };
      }
      this.#sequence++;
      const record = exchangeRecord(
        crypto.randomUUID(),
        this.head,
        this.authorId,
        `版本 ${this.#sequence}`,
        before,
        after
      );
      Object.assign(this.records, after);
      this.head = record.commitId;
      versions.push(record);
    }
    return versions;
  }
}
