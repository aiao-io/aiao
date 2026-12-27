/**
 * @fileoverview `bigint` 与 `binary` 列在工作树、提交与交换记录里的一致性套件。
 *
 * @remarks
 * 这两种值进不了 JSON，`patch` / `inversePatch` 里存的是信封。0.0.32 及更早的捕获没有包：`bigint` 一保存就报错，
 * 字节存成 `{"0":9,…}`。前半部分走一遍新写入的全程，后半部分拿存坏的旧条目与旧提交核对还原。
 * 由各适配器包的 `working-tree-commit-conformance.spec.ts` 调用，库要注册 {@link ConformanceBlob}。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type { AiaoRx, IAiaoRxChange, SwitchVersionActions, TransactionExecutor } from '@aiao/rx';
import {
  declareTrustedWrite,
  getAiaoRxChangeKey,
  getEntityMetadata,
  RX_CHANGE_CODEC_VERSION,
  RX_CHANGE_SCHEMA_VERSION,
  RX_CHANGE_VALUE_ENVELOPE_KEY,
  TrustedWriteIntent,
  uuid
} from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { computeCommitExchangeRecordFingerprint } from '../../commit/change-unit.js';
import { parseCommitExchangeRecord, serializeCommitExchangeRecord } from '../../commit/commit-exchange-json.js';
import type { CommitExchangeRecord } from '../../commit/commit-exchange.js';
import type { CommitOptions } from '../commit-command.js';
import { WorkingTreeEntry } from '../working-tree-entry.entity.js';
import { ConformanceBlob } from './conformance-entities.js';
import type { WorkingTreeConformanceSuiteContext } from './suite-context.js';

type Patch = Record<string, unknown> | null;
type BlobValues = Partial<Pick<ConformanceBlob, 'label' | 'amount' | 'bytes'>>;

const ALL = { where: { combinator: 'and' as const, rules: [] } };
const SIDE = 'conformance-special-values';

const envelopeOf = (type: 'bigint' | 'binary', value: string) => ({
  [RX_CHANGE_VALUE_ENVELOPE_KEY]: {
    codecVersion: RX_CHANGE_CODEC_VERSION,
    schemaVersion: RX_CHANGE_SCHEMA_VERSION,
    type,
    value
  }
});

const FIELDS = [
  {
    field: 'amount',
    before: 9007199254740993n,
    after: -9007199254740995n,
    storedBefore: envelopeOf('bigint', '9007199254740993'),
    storedAfter: envelopeOf('bigint', '-9007199254740995')
  },
  {
    field: 'bytes',
    before: Uint8Array.of(1, 2, 3),
    after: Uint8Array.of(9, 0, 255, 16),
    storedBefore: envelopeOf('binary', '010203'),
    storedAfter: envelopeOf('binary', '0900ff10')
  }
] as const;

const withTransaction = async <T>(rx: AiaoRx, run: (executor: TransactionExecutor) => Promise<T>): Promise<T> =>
  (await firstValueFrom(rx.localAdapter$)).transaction(async executor => run(executor));

const commitOptionsOf = async (rx: AiaoRx): Promise<CommitOptions> => {
  const status = await rx.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'special-values-conformance',
    operationId: uuid()
  };
};

const commitAll = async (rx: AiaoRx, message: string): Promise<string> => {
  const result = await rx.workingTree.commit(message, await commitOptionsOf(rx));
  if (!result.ok) throw new Error(`提交 ${message} 没有落库`);
  return result.commitId;
};

const discardAll = async (rx: AiaoRx): Promise<void> => {
  expect(await rx.workingTree.discard(await commitOptionsOf(rx))).toMatchObject({ ok: true });
};

const importAll = async (rx: AiaoRx, commits: readonly CommitExchangeRecord[]): Promise<void> => {
  expect(await rx.workingTree.importCommits(commits, await commitOptionsOf(rx))).toMatchObject({ ok: true });
};

const saveBlob = async (rx: AiaoRx, values: BlobValues): Promise<ConformanceBlob> => {
  const blob = rx.entityManager.instantiate(ConformanceBlob, { label: '甲', amount: null, bytes: null, ...values });
  await blob.save();
  return blob;
};

const change = async (blob: ConformanceBlob, values: BlobValues): Promise<void> => {
  Object.assign(blob, values);
  await blob.save();
};

const blobsOf = async (rx: AiaoRx): Promise<BlobValues[]> =>
  (await firstValueFrom(rx.entityManager.getRepository(ConformanceBlob).find(ALL))).map(({ label, amount, bytes }) => ({
    label,
    amount,
    bytes
  }));

/** 库里那一列此刻存的东西，不经实体缓存 */
const storedPatchOf = (rx: AiaoRx, column: 'patch' | 'inversePatch'): Promise<Patch> =>
  withTransaction(rx, async executor => {
    const { rows } = await executor.query(`SELECT "${column}" FROM ${executor.tableRef(WorkingTreeEntry)}`);
    expect(rows).toHaveLength(1);
    const [[stored]] = rows as unknown as [[unknown]];
    return (typeof stored === 'string' ? JSON.parse(stored) : stored) as Patch;
  });

/** 过一遍网络：两端之间走的是 JSON */
const overTheWire = (records: readonly CommitExchangeRecord[]): CommitExchangeRecord[] =>
  records.map(record => parseCommitExchangeRecord(JSON.parse(JSON.stringify(serializeCommitExchangeRecord(record)))));

const exportAll = async (rx: AiaoRx): Promise<CommitExchangeRecord[]> =>
  overTheWire((await rx.workingTree.exportCommits()).commits);

/** 0.0.32 及更早把字节交给 `JSON.stringify` 存成的样子 */
const legacyBytes = (bytes: Uint8Array): Record<string, number> =>
  JSON.parse(JSON.stringify(bytes)) as Record<string, number>;

const withBytes = (patch: Patch, bytes: unknown): Patch =>
  patch && Object.hasOwn(patch, 'bytes') ? { ...patch, bytes } : patch;

/** 把唯一那条条目改写成旧版本存坏的样子 */
const spoilEntry = (rx: AiaoRx, before: unknown, after: unknown): Promise<void> =>
  withTransaction(rx, async executor => {
    const repository = executor.getRepository(WorkingTreeEntry);
    const [entry] = await repository.find(ALL);
    await repository.update(entry, {
      patch: withBytes(entry.patch, after),
      inversePatch: withBytes(entry.inversePatch, before)
    });
  });

/** 旧版本提交过、又导出来的样子：指纹算在存坏的那一份上 */
const spoilRecord = (record: CommitExchangeRecord, before: Uint8Array, after: Uint8Array): CommitExchangeRecord => {
  const spoiled = {
    ...record,
    units: record.units.map(unit => ({
      ...unit,
      patch: withBytes(unit.patch, legacyBytes(after)),
      inversePatch: withBytes(unit.inversePatch, legacyBytes(before))
    }))
  };
  return { ...spoiled, contentFingerprint: computeCommitExchangeRecordFingerprint(spoiled) };
};

/** 远端拉来的一条，值是解码之后的 */
const pull = (
  rx: AiaoRx,
  kind: 'inserts' | 'updates',
  entityId: string,
  values: { readonly patch: Patch; readonly inversePatch: Patch }
): Promise<void> => {
  const { namespace, name: entity } = getEntityMetadata(ConformanceBlob);
  const actions: SwitchVersionActions = { inserts: new Map(), updates: new Map(), deletes: new Map() };
  actions[kind].set(getAiaoRxChangeKey({ namespace, entity, entityId } as IAiaoRxChange), values);
  return withTransaction(rx, async executor => {
    declareTrustedWrite(executor, {
      file: 'pull-batch.ts',
      symbol: 'pullBatchOnce',
      intent: TrustedWriteIntent.remote_sync
    });
    await executor.mergeChanges(actions, undefined, true);
  });
};

/**
 * 注册 `bigint` 与 `binary` 列的一致性用例。
 *
 * @param context - 调用点给的库工厂；库要注册 {@link ConformanceBlob}、装好历史与工作树插件并已 `enable()`
 *
 * @public
 */
export const workingTreeSpecialValuesConformanceSuite = (context: WorkingTreeConformanceSuiteContext): void => {
  describe(`[${context.name}] bigint 与 binary 列进工作树与提交`, () => {
    let rx: AiaoRx;

    beforeEach(async () => {
      rx = await context.createDatabase();
    });

    describe.each(FIELDS)('$field', ({ field, before, after, storedBefore, storedAfter }) => {
      it('保存、看改动、放弃：条目里是信封，放弃退回 HEAD', async () => {
        const blob = await saveBlob(rx, { [field]: before });
        await commitAll(rx, '基线');

        await change(blob, { [field]: after });

        expect((await rx.workingTree.status()).entryCount).toBe(1);
        const [entry] = (await rx.workingTree.diff()).entries;
        expect(entry.patch).toMatchObject({ [field]: storedAfter });
        expect(entry.inversePatch).toMatchObject({ [field]: storedBefore });
        expect(await storedPatchOf(rx, 'patch')).toMatchObject({ [field]: storedAfter });
        expect(await storedPatchOf(rx, 'inversePatch')).toMatchObject({ [field]: storedBefore });

        await discardAll(rx);
        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ [field]: before })]);
        expect((await rx.workingTree.status()).entryCount).toBe(0);
      });

      it('同一行改几次再放弃：退回第一次改之前', async () => {
        const blob = await saveBlob(rx, { [field]: before });
        await commitAll(rx, '基线');

        await change(blob, { [field]: null });
        await change(blob, { label: '乙' });
        await change(blob, { [field]: after });
        await discardAll(rx);

        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ label: '甲', [field]: before })]);
      });

      it('删掉再放弃：整行回来', async () => {
        const blob = await saveBlob(rx, { [field]: before });
        await commitAll(rx, '基线');

        await blob.remove();
        await discardAll(rx);

        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ label: '甲', [field]: before })]);
      });

      it('提交、恢复、切分支：每一步读到的都是原值', async () => {
        const blob = await saveBlob(rx, { [field]: before });
        const base = await commitAll(rx, '基线');
        const { branchId: main } = await rx.workingTree.status();
        await rx.versionManager.createBranch(SIDE);
        await change(blob, { [field]: after });
        const changed = await commitAll(rx, '改动');
        const [unit] = (await rx.workingTree.commitChanges(changed)).entries;
        expect(unit.patch).toMatchObject({ [field]: after });
        expect(unit.inversePatch).toMatchObject({ [field]: before });

        await rx.versionManager.switchBranch(SIDE);
        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ [field]: before })]);
        await rx.versionManager.switchBranch(main);
        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ [field]: after })]);

        expect(await rx.workingTree.restore({ commitId: base }, await commitOptionsOf(rx))).toMatchObject({
          ok: true,
          restoredCount: 1
        });
        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ [field]: before })]);
      });

      it('导出、过网络、在别处导入：两个提交都落得下，值不变', async () => {
        const blob = await saveBlob(rx, { [field]: before });
        await commitAll(rx, '基线');
        await change(blob, { [field]: after });
        await commitAll(rx, '改动');

        const other = await context.createDatabase();
        await importAll(other, await exportAll(rx));

        expect(await blobsOf(other)).toEqual([expect.objectContaining({ [field]: after })]);
      });

      it('拉来的新建与修改：同样进条目，放弃退回 HEAD', async () => {
        const id = uuid();
        const row = { label: '远端', amount: null, bytes: null, createdBy: null, updatedBy: null };
        const at = { createdAt: new Date(), updatedAt: new Date() };
        await pull(rx, 'inserts', id, { patch: { id, ...at, ...row, [field]: before }, inversePatch: null });
        await commitAll(rx, '拉来的');

        await pull(rx, 'updates', id, { patch: { [field]: after }, inversePatch: { [field]: before } });

        expect(await storedPatchOf(rx, 'patch')).toMatchObject({ [field]: storedAfter });
        expect(await storedPatchOf(rx, 'inversePatch')).toMatchObject({ [field]: storedBefore });
        await discardAll(rx);
        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ [field]: before })]);
      });
    });

    describe('旧版本存坏的字节', () => {
      const BEFORE = Uint8Array.of(1, 2, 3);
      const AFTER = Uint8Array.from({ length: 12 }, (_, index) => 255 - index);

      /** 一行基线，加一条旧版本留下的未提交修改 */
      const openSpoiled = async (before: Uint8Array, after: Uint8Array): Promise<ConformanceBlob> => {
        const blob = await saveBlob(rx, { bytes: before });
        await commitAll(rx, '基线');
        await change(blob, { bytes: after });
        await spoilEntry(rx, legacyBytes(before), legacyBytes(after));
        return blob;
      };

      it('没提交的条目：看改动时已经还原，放弃退回 HEAD', async () => {
        await openSpoiled(BEFORE, AFTER);

        const [entry] = (await rx.workingTree.diff()).entries;
        expect(entry.patch).toMatchObject({ bytes: envelopeOf('binary', 'fffefdfcfbfaf9f8f7f6f5f4') });
        expect(entry.inversePatch).toMatchObject({ bytes: envelopeOf('binary', '010203') });

        await discardAll(rx);
        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ bytes: BEFORE })]);
      });

      it('没提交的条目：接着改再放弃，也退回 HEAD', async () => {
        const blob = await openSpoiled(BEFORE, AFTER);

        await change(blob, { bytes: null, label: '乙' });
        await discardAll(rx);

        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ label: '甲', bytes: BEFORE })]);
      });

      it('空的字节存成了 {}：还原成空字节，不是没有值', async () => {
        await openSpoiled(new Uint8Array(0), AFTER);

        await discardAll(rx);

        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ bytes: new Uint8Array(0) })]);
      });

      it.each([undefined, { maxEntries: 1 }])('没提交的条目：提交进去的是信封，别处导得进（上限 %o）', async limit => {
        await openSpoiled(BEFORE, AFTER);

        const options = await commitOptionsOf(rx);
        expect(await rx.workingTree.commit('升级之后提交', limit ? { ...options, limit } : options)).toMatchObject({
          ok: true
        });

        const records = await exportAll(rx);
        expect(records.at(-1)!.units[0].patch).toMatchObject({
          bytes: envelopeOf('binary', 'fffefdfcfbfaf9f8f7f6f5f4')
        });
        const other = await context.createDatabase();
        await importAll(other, records);
        expect(await blobsOf(other)).toEqual([expect.objectContaining({ bytes: AFTER })]);
      });

      /** 旧版本提交并导出的全部提交：启用时的基线节点、新建、修改 */
      const spoiledRecords = async (): Promise<CommitExchangeRecord[]> => {
        const blob = await saveBlob(rx, { bytes: BEFORE });
        await commitAll(rx, '基线');
        await change(blob, { bytes: AFTER });
        await commitAll(rx, '改动');
        const [root, created, changed] = await exportAll(rx);
        return [root, spoilRecord(created, BEFORE, BEFORE), spoilRecord(changed, BEFORE, AFTER)];
      };

      it('已经提交的：导得进，明细是原值，恢复到旧提交与再导出都不受影响', async () => {
        const records = await spoiledRecords();
        const other = await context.createDatabase();

        await importAll(other, records);

        expect(await blobsOf(other)).toEqual([expect.objectContaining({ bytes: AFTER })]);
        const [unit] = (await other.workingTree.commitChanges(records[2].commitId)).entries;
        expect(unit.patch).toMatchObject({ bytes: AFTER });
        // 提交不可变，指纹算在存坏的那一份上：再导出时原样交出去
        expect(await exportAll(other)).toEqual(records);
        expect(
          await other.workingTree.restore({ commitId: records[1].commitId }, await commitOptionsOf(other))
        ).toMatchObject({ ok: true });
        expect(await blobsOf(other)).toEqual([expect.objectContaining({ bytes: BEFORE })]);
        await discardAll(other);
        expect(await blobsOf(other)).toEqual([expect.objectContaining({ bytes: AFTER })]);
      });

      it('已经提交的：导入到非激活分支，切过去读到原值', async () => {
        const records = await spoiledRecords();
        const other = await context.createDatabase();
        const { branchId: trunk } = await other.workingTree.status();
        await importAll(other, records.slice(0, -1));
        await other.versionManager.createBranch(SIDE);
        await other.versionManager.switchBranch(SIDE);
        const { branches } = await other.workingTree.branchSummary(trunk);
        const { headRevision } = branches.find(branch => branch.branchId === trunk)!;

        expect(
          await other.workingTree.importCommitsToBranch(trunk, records.slice(-1), {
            expectedHeadRevision: headRevision
          })
        ).toMatchObject({ ok: true });
        await other.versionManager.switchBranch(trunk);

        expect(await blobsOf(other)).toEqual([expect.objectContaining({ bytes: AFTER })]);
      });

      it('认不出来的：说清是哪个实体哪个字段，条目与业务表都不动', async () => {
        await openSpoiled(BEFORE, AFTER);
        await spoilEntry(rx, { 0: 1, 2: 3 }, legacyBytes(AFTER));

        const options = await commitOptionsOf(rx);
        await expect(rx.workingTree.diff()).rejects.toThrow('ConformanceBlob.bytes');
        await expect(rx.workingTree.commit('提交', options)).rejects.toThrow('ConformanceBlob.bytes');
        await expect(rx.workingTree.discard(options)).rejects.toThrow('ConformanceBlob.bytes');

        expect((await rx.workingTree.status()).entryCount).toBe(1);
        expect(await blobsOf(rx)).toEqual([expect.objectContaining({ bytes: AFTER })]);
      });
    });
  });
};
