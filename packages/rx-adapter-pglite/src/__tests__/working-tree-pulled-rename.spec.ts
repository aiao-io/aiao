/**
 * @fileoverview 拉取到别人改名之后提交：导入到别的设备、恢复、放弃，下级都跟着它原来的上级。
 *
 * @remarks
 * 服务端的级联改动不进变更日志，提交里下级写着的仍是上级改名之前的旧号。写这样的一批，不能当成下级要挂到旧号上去。
 */
import {
  AiaoRx,
  AiaoRxUniqueHandoverError,
  Entity,
  EntityBase,
  getEntityMetadata,
  OnUpdateAction,
  PropertyType,
  SyncType,
  uuid,
  type EntityType,
  type RemoteChange
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { newScript, SCRIPTED_REMOTE_ADAPTER, ScriptedRemote, type RemoteScript } from './scripted-remote-fixture.js';

@Entity({
  name: 'RenamedRoom',
  properties: [{ name: 'slot', type: PropertyType.string }],
  indexes: [{ name: 'slot', properties: ['slot'], unique: true }]
})
class RenamedRoom extends EntityBase {
  declare slot: string;
}

/** 按房间号跟着房间 */
@Entity({
  name: 'RenamedGoods',
  properties: [{ name: 'slot', type: PropertyType.string, nullable: true }],
  foreignKeys: [
    {
      name: 'by_slot',
      properties: ['slot'],
      mappedEntity: 'RenamedRoom',
      mappedProperties: ['slot'],
      onUpdate: OnUpdateAction.CASCADE
    }
  ]
})
class RenamedGoods extends EntityBase {
  declare slot: string | null;
}

const instances: AiaoRx[] = [];
afterEach(async () => {
  for (const rx of instances.splice(0)) await rx.disconnectAll();
});

/** 不给 `script` 的只在本机用，不同步：提交导不进同步着的实体 */
const open = async (script?: RemoteScript): Promise<AiaoRx> => {
  const local = { adapter: 'pglite' };
  const rx = new AiaoRx({
    dbName: `working-tree-pulled-rename-${uuid()}`,
    context: { userId: 'tester', clientId: 'me' },
    entities: [RenamedRoom, RenamedGoods],
    sync:
      script ?
        { type: SyncType.Full, local, remote: { adapter: SCRIPTED_REMOTE_ADAPTER } }
      : { type: SyncType.None, local }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  if (script) rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => new ScriptedRemote(db, script));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  rx.use(aiaoRxPluginWorkingTree);
  instances.push(rx);
  await rx.connect('pglite');
  if (script) await rx.connect(SCRIPTED_REMOTE_ADAPTER);
  await rx.workingTree.enable();
  return rx;
};

/** 别的客户端把一行改到这个号；`before` 不给就是新建 */
const writeRemotely = (
  script: RemoteScript,
  EntityClass: EntityType,
  entityId: string,
  slot: string,
  before?: string
): void => {
  const { namespace, name } = getEntityMetadata(EntityClass);
  const id = script.log.length + 1;
  const now = new Date();
  const created = { id: entityId, slot, createdAt: now, updatedAt: now, createdBy: null, updatedBy: null };
  script.log.push({
    id,
    namespace,
    entity: name,
    entityId,
    branchId: 'main',
    type: before === undefined ? 'INSERT' : 'UPDATE',
    clientId: 'other',
    createdAt: now,
    updatedAt: now,
    transactionId: null,
    localId: id,
    patch: before === undefined ? created : { slot },
    inversePatch: before === undefined ? null : { slot: before }
  } as unknown as RemoteChange);
};

const optionsOf = async (rx: AiaoRx) => {
  const status = await rx.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'tester',
    operationId: uuid()
  };
};

const commit = async (rx: AiaoRx, message: string): Promise<string> => {
  const result = await rx.workingTree.commit(message, await optionsOf(rx));
  if (!result.ok) throw new Error(`提交 ${message} 没有落库`);
  return result.commitId;
};

/** 每一行现在在哪个号 */
const slotsOf = async (rx: AiaoRx): Promise<Record<string, string | null>> => {
  const adapter = await rx.getAdapter('pglite');
  const readSlots = async (EntityClass: EntityType) =>
    (await adapter.getRepository(EntityClass).find({ where: { combinator: 'and', rules: [] } })) as RenamedGoods[];
  const rows = [...(await readSlots(RenamedRoom)), ...(await readSlots(RenamedGoods))];
  return Object.fromEntries(rows.map(({ id, slot }) => [id, slot]));
};

describe.each([
  ['旧号空着', false],
  ['旧号又有别的房间接手', true]
])('拉取到改名之后提交：%s', (_title, hasHeir) => {
  /** 两间房已经提交过；货物新来到 A，A 随后改名 B，服务端把货物带到 B。交回第一个提交与拉取后的样子 */
  const pullRename = async () => {
    const script = newScript();
    const [renamed, heir, goods] = [uuid(), uuid(), uuid()];
    const rx = await open(script);
    writeRemotely(script, RenamedRoom, renamed, 'A');
    writeRemotely(script, RenamedRoom, heir, 'Z');
    await rx.syncManager.pull();
    const base = await commit(rx, '两间房');
    writeRemotely(script, RenamedGoods, goods, 'A');
    writeRemotely(script, RenamedRoom, renamed, 'B', 'A');
    if (hasHeir) writeRemotely(script, RenamedRoom, heir, 'A', 'Z');
    await rx.syncManager.pull();
    const pulled = await slotsOf(rx);
    expect(pulled).toEqual({ [renamed]: 'B', [heir]: hasHeir ? 'A' : 'Z', [goods]: 'B' });
    await commit(rx, '货物与改名');
    return { rx, base, pulled };
  };

  it('导入到别的设备', async () => {
    const { rx, pulled } = await pullRename();
    const other = await open();
    const { commits } = await rx.workingTree.exportCommits({});
    expect(await other.workingTree.importCommits(commits, await optionsOf(other))).toMatchObject({ ok: true });
    expect(await slotsOf(other)).toEqual(pulled);
  });

  it('导入到别的设备之后，在那里恢复到改名之前，再放弃', async () => {
    const { rx, base, pulled } = await pullRename();
    const other = await open();
    const { commits } = await rx.workingTree.exportCommits({});
    await other.workingTree.importCommits(commits, await optionsOf(other));
    expect(await other.workingTree.restore({ commitId: base }, await optionsOf(other))).toMatchObject({ ok: true });
    expect(await other.workingTree.discard(await optionsOf(other))).toMatchObject({ ok: true });
    expect(await slotsOf(other)).toEqual(pulled);
  });

  it('恢复到改名之前，再放弃', async () => {
    const { rx, base, pulled } = await pullRename();
    expect(await rx.workingTree.restore({ commitId: base }, await optionsOf(rx))).toMatchObject({ ok: true });
    expect(await rx.workingTree.discard(await optionsOf(rx))).toMatchObject({ ok: true });
    expect(await slotsOf(rx)).toEqual(pulled);
    expect((await rx.workingTree.status()).entryCount).toBe(0);
  });
});

it('拉取到两间房换了号、新来的货物写着其中一个号：说不清它跟着谁，导入整批拒绝，一行不动', async () => {
  const script = newScript();
  const [a, b, goods] = [uuid(), uuid(), uuid()];
  const rx = await open(script);
  writeRemotely(script, RenamedRoom, a, 'A');
  writeRemotely(script, RenamedRoom, b, 'B');
  await rx.syncManager.pull();
  const base = await commit(rx, '两间房');
  const other = await open();
  await other.workingTree.importCommits((await rx.workingTree.exportCommits({})).commits, await optionsOf(other));
  const before = await slotsOf(other);

  // 换完才来的
  writeRemotely(script, RenamedRoom, a, '临时', 'A');
  writeRemotely(script, RenamedRoom, b, 'A', 'B');
  writeRemotely(script, RenamedRoom, a, 'B', '临时');
  await rx.syncManager.pull();
  writeRemotely(script, RenamedGoods, goods, 'A');
  await rx.syncManager.pull();
  expect(await slotsOf(rx)).toEqual({ [a]: 'B', [b]: 'A', [goods]: 'A' });
  await commit(rx, '换号，来了一件货物');

  const { commits } = await rx.workingTree.exportCommits({ afterCommitId: base });
  await expect(other.workingTree.importCommits(commits, await optionsOf(other))).rejects.toThrow(
    AiaoRxUniqueHandoverError
  );
  expect(await slotsOf(other)).toEqual(before);
  expect(await other.workingTree.status()).toMatchObject({ entryCount: 0 });
});

describe('恢复过拉来的改名，再提交：条目都记成本机的，下级写着的仍是旧号', () => {
  /** 拉来的提交之后，恢复到它之前、又恢复到它，各提交一次 */
  const restoreTwice = async (isRoomFirst: boolean) => {
    const script = newScript();
    const [renamed, heir, goods] = [uuid(), uuid(), uuid()];
    const rx = await open(script);
    writeRemotely(script, RenamedRoom, renamed, 'A');
    writeRemotely(script, RenamedRoom, heir, 'Z');
    await rx.syncManager.pull();
    const base = await commit(rx, '两间房');
    if (isRoomFirst) {
      writeRemotely(script, RenamedRoom, renamed, 'Y', 'A');
      writeRemotely(script, RenamedRoom, renamed, 'A', 'Y');
      await rx.syncManager.pull();
    }
    writeRemotely(script, RenamedGoods, goods, 'A');
    writeRemotely(script, RenamedRoom, renamed, 'B', 'A');
    writeRemotely(script, RenamedRoom, heir, 'A', 'Z');
    await rx.syncManager.pull();
    const pulled = await commit(rx, '货物与改名');
    await rx.workingTree.restore({ commitId: base }, await optionsOf(rx));
    const back = await commit(rx, '恢复到改名之前');
    await rx.workingTree.restore({ commitId: pulled }, await optionsOf(rx));
    await commit(rx, '又恢复到改名之后');
    const wanted = { [renamed]: 'B', [heir]: 'A', [goods]: 'B' };
    expect(await slotsOf(rx)).toEqual(wanted);
    const { commits } = await rx.workingTree.exportCommits({});
    return { base, back, commits, wanted };
  };

  it.each([
    ['货物先来', false],
    ['房间先改过', true]
  ])('%s：只导入最后一个提交，货物也跟着它原来的房间', async (_title, isRoomFirst) => {
    const { base, back, commits, wanted } = await restoreTwice(isRoomFirst);
    const shallow = await open();
    const rows = commits.find(({ commitId }) => commitId === base)!.units;
    const last = commits.slice(-1);
    expect(
      await shallow.workingTree.importCommits(last, {
        ...(await optionsOf(shallow)),
        shallow: { parentId: back, rows }
      })
    ).toMatchObject({ ok: true });
    expect(await slotsOf(shallow)).toEqual(wanted);
  });

  it('从头导入：货物也跟着它原来的房间', async () => {
    const { commits, wanted } = await restoreTwice(true);
    const other = await open();
    expect(await other.workingTree.importCommits(commits, await optionsOf(other))).toMatchObject({ ok: true });
    expect(await slotsOf(other)).toEqual(wanted);
  });
});
