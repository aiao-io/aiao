/**
 * @fileoverview `mergeChanges` 另外写进变更日志的记录（`localChanges`）带加密字段：收的是日志里那样的信封，原样写下；给明文就拒绝。
 *
 * PGlite 一侧同名用例在 `packages/rx-adapter-pglite/src/__tests__/encrypted-local-changes.spec.ts`。
 */
import { AiaoRxChange, type SwitchVersionActions } from '@aiao/rx';
import {
  ENCRYPTED_SENTINELS,
  EncryptedAuditedUser,
  SENTINEL_CC,
  SENTINEL_CC_ROTATED,
  SENTINEL_JSON
} from '@aiao/rx-test/encrypted';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { AiaoRxAdapterElectron } from '../AiaoRxAdapterElectron.js';
import { electronEncryptedAdapterFactory, stopElectronTestHost } from './electron-adapter-factory.js';

type LoggedChange = Omit<AiaoRxChange, 'id'>;

const ALL: { where: { combinator: 'and'; rules: [] } } = { where: { combinator: 'and', rules: [] } };
const BEFORE = { name: 'before', creditCardInfo: SENTINEL_CC, metadata: { hidden: SENTINEL_JSON } };
const AFTER = { name: 'after', creditCardInfo: SENTINEL_CC_ROTATED, metadata: null };

let adapter: AiaoRxAdapterElectron;
let user: EncryptedAuditedUser;
/** 把那次修改退回去的一条记录，两个补丁都照抄日志 */
let back: LoggedChange;

const actionsOf = (...changes: LoggedChange[]): SwitchVersionActions => ({
  deletes: new Map(),
  inserts: new Map(),
  updates: new Map(
    changes.map(({ namespace, entity, entityId, patch, inversePatch }) => [
      `${namespace}:${entity}:${String(entityId)}`,
      { patch: patch ?? null, inversePatch: inversePatch ?? null }
    ])
  )
});

const changeLog = async () =>
  [...(await adapter.getRepository(AiaoRxChange).find(ALL))].sort((left, right) => left.id - right.id);

const storedUser = async () => (await adapter.getRepository(EncryptedAuditedUser).find(ALL))[0];

beforeAll(async () => {
  adapter = (await electronEncryptedAdapterFactory.createAdapter({
    entities: [EncryptedAuditedUser]
  })) as unknown as AiaoRxAdapterElectron;
  await adapter.encryption.unlock({ passphrase: 'local-changes-passphrase' });
  user = Object.assign(new EncryptedAuditedUser(), BEFORE);
  await user.save();
  await Object.assign(user, AFTER).save();
  const [, update] = await changeLog();
  back = {
    namespace: update.namespace,
    entity: update.entity,
    entityId: user.id,
    branchId: 'main',
    type: 'UPDATE',
    patch: update.inversePatch,
    inversePatch: update.patch
  } as LoggedChange;
});

afterAll(async () => {
  await adapter.rx.disconnectAll();
  stopElectronTestHost();
});

it('给的不是信封就拒绝，日志里一条也不多', async () => {
  const plain = { ...back, patch: { creditCardInfo: SENTINEL_CC } } as LoggedChange;
  await expect(adapter.mergeChanges(actionsOf(), [plain], true)).rejects.toThrow(TypeError);
  expect(await changeLog()).toHaveLength(2);
});

it('信封原样写进日志，撤销这一条时解回原值', async () => {
  await adapter.mergeChanges(actionsOf(back), [back], true);
  expect(await storedUser()).toMatchObject(BEFORE);

  const changes = await changeLog();
  expect(changes).toHaveLength(3);
  expect(changes[2]).toMatchObject({ patch: back.patch, inversePatch: back.inversePatch });
  expect(ENCRYPTED_SENTINELS.filter(sentinel => JSON.stringify(changes).includes(sentinel))).toEqual([]);

  await adapter.rx.versionManager.history().undo();
  expect(await storedUser()).toMatchObject(AFTER);
});
