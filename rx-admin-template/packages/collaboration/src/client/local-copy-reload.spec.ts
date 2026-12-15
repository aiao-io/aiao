import { describe, expect, it, vi } from 'vitest';
import type { Records } from '../model.js';
import { schemaModel } from '../schema.js';
import { assetSchema } from '../schema.testing.js';
import {
  judgeRestore,
  LocalCopyReload,
  planRestore,
  reloadRecords,
  reloadSettled,
  type ReloadBranch,
  type ReloadExport,
  type ReloadPackage,
  type ReloadPorts,
  type ReloadRecord
} from './local-copy-reload.js';
import type { PendingRow } from './pending-rows.js';

const category = schemaModel(assetSchema).entity('AssetCategory')!;
const asset = schemaModel(assetSchema).entity('Asset')!;
const row = (patch: Partial<PendingRow> & Pick<PendingRow, 'recordId' | 'operation'>): PendingRow => ({
  key: `assets:AssetCategory:${patch.recordId}`,
  entity: 'AssetCategory',
  before: null,
  after: null,
  fields: [],
  unchanged: false,
  ...patch
});
const record = (patch: Partial<ReloadRecord> & Pick<ReloadRecord, 'recordId' | 'operation'>): ReloadRecord => ({
  key: JSON.stringify(['t', 'AssetCategory', patch.recordId]),
  entity: 'AssetCategory',
  name: patch.recordId,
  fields: ['name'],
  before: null,
  after: null,
  ...patch
});

describe('导出时每条记录的净变化（ADMIN-US-236 AC#4）', () => {
  it('新增带整条记录的记录字段、修改只带改到的记录字段（系统字段不带）、删除只有改前；改后取读出的当前值，不用补丁原文', () => {
    const rows = [
      row({ recordId: 'a', operation: 'insert', after: { name: '补丁', updatedAt: 1 }, fields: ['name', 'updatedAt'] }),
      row({
        recordId: 'b',
        operation: 'update',
        before: { name: '旧', updatedAt: 1 },
        after: { name: '补丁里的新', updatedAt: 2 },
        fields: ['name', 'updatedAt']
      }),
      row({
        recordId: 'c',
        operation: 'delete',
        before: { name: '删掉的', description: '说明' },
        fields: ['name', 'description']
      })
    ];
    const current: Records = {
      a: { entity: 'AssetCategory', fields: { name: '新增', description: null } },
      b: { entity: 'AssetCategory', fields: { name: '读出的新', description: '不动' } }
    };
    const records = reloadRecords('t1', rows, current, assetSchema);
    expect(records).toEqual([
      expect.objectContaining({
        key: JSON.stringify(['t1', 'AssetCategory', 'a']),
        operation: 'insert',
        fields: ['name', 'description'],
        before: null,
        after: { name: '新增', description: null }
      }),
      expect.objectContaining({
        operation: 'update',
        fields: ['name'],
        before: { name: '旧' },
        after: { name: '读出的新' }
      }),
      expect.objectContaining({
        operation: 'delete',
        name: '删掉的',
        fields: ['name', 'description'],
        before: { name: '删掉的', description: '说明' },
        after: null
      })
    ]);
  });

  it('清单不认识的实体整组拒绝', () => {
    expect(() =>
      reloadRecords('t', [{ ...row({ recordId: 'x', operation: 'insert' }), entity: 'Nope' }], {}, assetSchema)
    ).toThrow(expect.objectContaining({ code: 'invalid' }));
  });
});

describe('放回时逐条判定（ADMIN-US-236 步骤 4，AC#4、AC#5）', () => {
  const update = record({ recordId: 'r', operation: 'update', before: { name: '旧' }, after: { name: '新' } });

  it('改前值与重新载入的当前值一致：写回改后值，标「已放回」', () => {
    expect(judgeRestore(update, { name: '旧', description: 'x' }, category, true)).toEqual({
      state: 'restored',
      change: { operation: 'update', entity: 'AssetCategory', id: 'r', fields: { name: '新' } }
    });
  });

  it('当前值已等于导出的改后值（那次上传其实已被云端接受）：不写，标「已在云端」', () => {
    expect(judgeRestore(update, { name: '新' }, category, true)).toEqual({ state: 'in-cloud', change: null });
  });

  it('改前值与当前值不一致、记录已不在、或起点版本在重新载入的主干里找不到：标「需核对」，不写（AC#5）', () => {
    expect(judgeRestore(update, { name: '别人改的' }, category, true)).toEqual({ state: 'needs-review', change: null });
    expect(judgeRestore(update, undefined, category, true)).toEqual({ state: 'needs-review', change: null });
    expect(judgeRestore(update, { name: '旧' }, category, false)).toEqual({ state: 'needs-review', change: null });
  });

  it('新增：记录不在则新增整条；已在且取值相同为「已在云端」；已在而取值不同为「需核对」', () => {
    const insert = record({
      recordId: 'n',
      operation: 'insert',
      fields: ['name', 'description'],
      after: { name: '新增', description: null }
    });
    expect(judgeRestore(insert, undefined, category, true)).toEqual({
      state: 'restored',
      change: { operation: 'insert', entity: 'AssetCategory', id: 'n', fields: { name: '新增', description: null } }
    });
    expect(judgeRestore(insert, { name: '新增' }, category, true).state).toBe('in-cloud');
    expect(judgeRestore(insert, { name: '别的', description: null }, category, true).state).toBe('needs-review');
  });

  it('删除：记录还在且改前值一致则删除；已不在为「已在云端」；改过了为「需核对」', () => {
    const remove = record({ recordId: 'd', operation: 'delete', before: { name: '旧' } });
    expect(judgeRestore(remove, { name: '旧' }, category, true)).toEqual({
      state: 'restored',
      change: { operation: 'delete', entity: 'AssetCategory', id: 'd' }
    });
    expect(judgeRestore(remove, undefined, category, true).state).toBe('in-cloud');
    expect(judgeRestore(remove, { name: '改过' }, category, true).state).toBe('needs-review');
  });

  it('新增后删除与没有字段差异的修改：没有可写的，标「已放回」', () => {
    expect(judgeRestore(record({ recordId: 'z', operation: 'insert-delete' }), undefined, category, true)).toEqual({
      state: 'restored',
      change: null
    });
    expect(judgeRestore(record({ recordId: 'u', operation: 'update', fields: [] }), {}, category, true).state).toBe(
      'restored'
    );
  });

  it('取值按字段归一后比较：日期的时区写法不同、缺失与 null 视为相同', () => {
    const dated: ReloadRecord = {
      ...record({ recordId: 'p', operation: 'update' }),
      entity: 'Asset',
      fields: ['purchaseDate', 'status'],
      before: { purchaseDate: '2026-01-01T08:00:00+08:00', status: null },
      after: { purchaseDate: '2026-02-01T00:00:00.000Z', status: 'ok' }
    };
    expect(judgeRestore(dated, { purchaseDate: '2026-01-01T00:00:00.000Z' }, asset, true).state).toBe('restored');
  });
});

describe('一条分支的放回计划', () => {
  const branch: ReloadBranch = {
    taskId: 't',
    name: '分支甲',
    nameSource: 'user',
    registered: true,
    base: 'b',
    remoteHead: 'h',
    mirror: false,
    records: [
      record({ recordId: 'a', operation: 'update', before: { name: '旧' }, after: { name: '新' } }),
      record({ recordId: 'b', operation: 'update', before: { name: '旧' }, after: { name: '新' } })
    ]
  };
  const current: Records = {
    a: { entity: 'AssetCategory', fields: { name: '旧' } },
    b: { entity: 'AssetCategory', fields: { name: '别人改的' } }
  };

  it('「需核对」的不写，其余照常放回；核对条目并排带导出的改前、改后与当前值（AC#5）', () => {
    const plan = planRestore(branch, current, assetSchema, { startFound: true, abandoned: false });
    expect(plan.changes).toEqual([{ operation: 'update', entity: 'AssetCategory', id: 'a', fields: { name: '新' } }]);
    expect(plan.written).toBe(false);
    expect(plan.checks.map(check => [check.recordId, check.state])).toEqual([
      ['a', 'restored'],
      ['b', 'needs-review']
    ]);
    expect(plan.checks[1]).toMatchObject({
      branch: '分支甲',
      before: { name: '旧' },
      after: { name: '新' },
      current: { name: '别人改的' }
    });
  });

  it('选了放弃（没有编辑权，AC#10）：全部标「已放弃」，一条都不写', () => {
    const plan = planRestore(branch, current, assetSchema, { startFound: true, abandoned: true });
    expect(plan).toMatchObject({ changes: [], written: true });
    expect(plan.checks.map(check => check.state)).toEqual(['abandoned', 'abandoned']);
  });
});

/** 修复包存储与端口的替身：记下调用顺序。 */
function harness(exported: Partial<ReloadExport> = {}, options: { canEdit?: boolean } = {}) {
  let stored: ReloadPackage | undefined;
  const calls: string[] = [];
  const branchA: ReloadBranch = {
    taskId: 'a',
    name: '分支甲',
    nameSource: 'user',
    registered: true,
    base: 'b0',
    remoteHead: 'h1',
    mirror: false,
    records: [
      record({ recordId: 'a1', operation: 'update', before: { name: '旧' }, after: { name: '新' } }),
      record({ recordId: 'a2', operation: 'update', before: { name: '旧' }, after: { name: '新' } })
    ]
  };
  const result: ReloadExport = {
    origin: 'a',
    branches: [branchA],
    unreadable: [],
    lists: [{ name: '分支甲', rows: [row({ recordId: 'a1', operation: 'update' })] }],
    ...exported
  };
  const precheck = vi.fn<ReloadPorts['precheck']>(async () => ({ ok: true, others: 1 }));
  const ports: ReloadPorts = {
    store: {
      get: async () => stored && structuredClone(stored),
      put: async value => {
        stored = structuredClone(value);
      },
      delete: async () => {
        stored = undefined;
      }
    },
    exportBranches: async () => {
      calls.push('export');
      return result;
    },
    download: () => void calls.push('download'),
    precheck,
    canEdit: () => options.canEdit ?? true,
    remove: async () => void calls.push('remove'),
    reload: async progress => {
      calls.push('reload');
      progress(1, 2);
    },
    plan: async (branch, abandoned) => {
      calls.push(`plan:${branch.taskId}`);
      return planRestore(
        branch,
        {
          a1: { entity: 'AssetCategory', fields: { name: '旧' } },
          a2: { entity: 'AssetCategory', fields: { name: '冲突' } }
        },
        assetSchema,
        { startFound: true, abandoned }
      );
    },
    write: async branch => void calls.push(`write:${branch.taskId}`),
    finish: async origin => void calls.push(`finish:${origin}`)
  };
  return { ports, calls, precheck, branchA, stored: () => stored, reload: new LocalCopyReload(ports) };
}

describe('重修复的流程（ADMIN-US-236 步骤二）', () => {
  it('先导出并下载清单，预检通过时交回可以开始；确认之后移除、重新载入、放回，回到原分支（AC#4）', async () => {
    const { reload, calls, stored } = harness({
      branches: [
        {
          taskId: 'a',
          name: '分支甲',
          nameSource: 'user',
          registered: true,
          base: 'b0',
          remoteHead: 'h1',
          mirror: false,
          records: [record({ recordId: 'a1', operation: 'update', before: { name: '旧' }, after: { name: '新' } })]
        }
      ]
    });
    const steps: string[] = [];
    expect(await reload.prepare(step => steps.push(step))).toEqual({
      kind: 'ready',
      others: 1,
      records: 1,
      branches: ['分支甲']
    });
    expect(calls).toEqual(['export', 'download']);
    expect(stored()).toMatchObject({ kind: 'reload', step: 'exported', origin: 'a' });
    // 停在导出那一步时还没有进行中的修复（本机副本没动过）
    expect(await reload.pending()).toBeNull();
    const progress = vi.fn();
    const outcome = await reload.run(step => steps.push(step), progress);
    expect(outcome.kind).toBe('done');
    expect(outcome.checks.map(check => check.state)).toEqual(['restored']);
    expect(steps).toEqual(['export', 'precheck', 'reload', 'restore', 'finish']);
    expect(progress).toHaveBeenCalledWith(1, 2);
    expect(calls).toEqual(['export', 'download', 'remove', 'reload', 'plan:a', 'write:a', 'finish:a']);
    expect(stored()).toBeUndefined();
  });

  it('没有修改时不下载清单（没有未推送修改的只读成员只有移除与重新载入两步，AC#9）', async () => {
    const { reload, calls } = harness({ branches: [], lists: [] }, { canEdit: false });
    expect(await reload.prepare()).toMatchObject({ kind: 'ready', records: 0 });
    const outcome = await reload.run();
    expect(outcome).toEqual({ kind: 'done', checks: [] });
    expect(calls).toEqual(['export', 'remove', 'reload', 'finish:a']);
  });

  it('预检没过：停在预检，本机副本没有被移除；再点时重新导出（拦下期间别的标签页可能保存了修改，AC#8）', async () => {
    const { reload, calls, precheck } = harness();
    precheck.mockResolvedValueOnce({ ok: false, reason: '标签页「{v0}」有未保存的输入', values: { v0: '/x' } });
    expect(await reload.prepare()).toEqual({
      kind: 'blocked',
      reason: '标签页「{v0}」有未保存的输入',
      values: { v0: '/x' },
      records: 2
    });
    expect(calls).toEqual(['export', 'download']);
    expect(await reload.prepare()).toMatchObject({ kind: 'ready', others: 1 });
    expect(calls).toEqual(['export', 'download', 'export', 'download']);
    // 通过之后同一次引导里再点：用同一份导出
    expect(await reload.prepare()).toMatchObject({ kind: 'ready', others: 1 });
    expect(calls).toEqual(['export', 'download', 'export', 'download']);
  });

  it('有「需核对」的条目：停在核对清单，逐条点「我已核对」之后才收尾（AC#5）', async () => {
    const { reload, calls, stored } = harness();
    await reload.prepare();
    const outcome = await reload.run();
    expect(outcome.kind).toBe('review');
    expect(outcome.checks.map(check => [check.recordId, check.state])).toEqual([
      ['a1', 'restored'],
      ['a2', 'needs-review']
    ]);
    expect(stored()).toMatchObject({ step: 'restored' });
    expect(calls.at(-1)).toBe('write:a');
    const key = outcome.checks[1]!.key;
    expect(await reload.acknowledge(key)).toMatchObject({ kind: 'done' });
    expect(calls.at(-1)).toBe('finish:a');
    expect(stored()).toBeUndefined();
  });

  it('读不出的分支：停在导出一步，逐一确认放弃之后才继续；取消后零变化（AC#7）', async () => {
    const { reload, calls, stored } = harness({ unreadable: [{ taskId: 'x', name: '损坏的分支' }] });
    expect(await reload.prepare()).toEqual({
      kind: 'unreadable',
      branches: [{ taskId: 'x', name: '损坏的分支' }],
      records: 2
    });
    await reload.cancel();
    expect(stored()).toBeUndefined();
    expect(calls).not.toContain('remove');
    // 再来一次：确认放弃之后才走到预检
    expect((await reload.prepare()).kind).toBe('unreadable');
    await reload.release('x');
    expect(await reload.prepare()).toMatchObject({ kind: 'ready' });
  });

  it('没有编辑权又有未推送修改：先下载清单再停在导出一步；取消零变化；放弃之后才继续，核对清单标「已放弃」（AC#10）', async () => {
    const { reload, calls, stored } = harness({}, { canEdit: false });
    expect(await reload.prepare()).toEqual({ kind: 'forbidden', records: 2 });
    expect(calls).toEqual(['export', 'download']);
    await reload.cancel();
    expect(stored()).toBeUndefined();
    expect((await reload.prepare()).kind).toBe('forbidden');
    await reload.abandon();
    expect(await reload.prepare()).toMatchObject({ kind: 'ready' });
    const outcome = await reload.run();
    expect(outcome.kind).toBe('done');
    expect(outcome.checks.map(check => check.state)).toEqual(['abandoned', 'abandoned']);
    expect(calls).not.toContain('write:a');
  });

  it('中途被打断（移除之后、重新载入完成之前）：修复包标着移除中，是进行中的修复；不能取消；继续后结果与一次完成相同（AC#6）', async () => {
    const { reload, ports, calls, stored } = harness();
    await reload.prepare();
    const reloadPort = ports.reload;
    ports.reload = async () => {
      throw new Error('断网');
    };
    await expect(reload.run()).rejects.toThrow('断网');
    expect(stored()).toMatchObject({ step: 'removing' });
    expect(await reload.pending()).toMatchObject({ step: 'removing' });
    await reload.cancel();
    expect(stored()).toMatchObject({ step: 'removing' });
    ports.reload = reloadPort;
    const outcome = await reload.run();
    expect(outcome.kind).toBe('review');
    expect(calls.filter(call => call === 'remove')).toHaveLength(2);
  });

  it('放回中途被打断：已算好的计划不重算，写过的分支不再写', async () => {
    const { reload, ports, calls, stored } = harness();
    await reload.prepare();
    const write = ports.write;
    ports.write = async () => {
      throw new Error('页面被关');
    };
    await expect(reload.run()).rejects.toThrow('页面被关');
    expect(stored()?.plans['a']).toMatchObject({ written: false });
    ports.write = write;
    await reload.run();
    expect(calls.filter(call => call === 'plan:a')).toHaveLength(1);
    expect(calls.filter(call => call === 'write:a')).toHaveLength(1);
    expect(await reload.run()).toMatchObject({ kind: 'review' });
    expect(calls.filter(call => call === 'write:a')).toHaveLength(1);
  });

  it('核对清单收尾的判定：只有做到核对这一步、「需核对」的都点过「我已核对」才算', () => {
    const base: ReloadPackage = {
      kind: 'reload',
      step: 'reloaded',
      origin: null,
      branches: [],
      unreadable: [],
      released: [],
      abandoned: false,
      plans: {},
      acknowledged: []
    };
    expect(reloadSettled(base)).toBe(false);
    expect(reloadSettled({ ...base, step: 'restored' })).toBe(true);
  });

  it('没有修复包时继续与「我已核对」都按没有进行中的修复拒绝；轻修复的修复包不当作重修复', async () => {
    const { reload, ports } = harness();
    await expect(reload.run()).rejects.toMatchObject({ code: 'missing' });
    ports.store.get = async () => ({ kind: 'mirror' });
    expect(await reload.pending()).toBeNull();
    await expect(reload.acknowledge('k')).rejects.toMatchObject({ code: 'missing' });
  });
});
