import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 示例应用（`tests/fixtures/sample-application`）：带自己迁移与安装基线的应用，内容中性。一张可以推送的分区表 `sample_notes`，换掉平台的
 * 分区函数，在 `rx_team.records` 上挂一个触发器，自带登记日志的两个辅助函数。
 */
export const sampleApplication = fileURLToPath(new URL('../../tests/fixtures/sample-application', import.meta.url));

/** 示例应用的迁移，按执行的次序。 */
export const sampleMigrations = Object.freeze(['202701010001_sample_buckets.sql', '202701010002_sample_notes.sql']);

/** 示例应用的分区表与它登记的实体。 */
export const sampleTable = 'sample_notes';
export const sampleEntity = 'SampleNote';

/** 一份应用目录的副本。 */
export interface ApplicationCopy {
  readonly directory: string;
  /** 改写或新增一个文件，路径相对应用目录。 */
  readonly write: (file: string, content: string) => Promise<void>;
  readonly remove: () => Promise<void>;
}

/** 把示例应用复制到临时目录，用例在副本上改。 */
export async function copySampleApplication(): Promise<ApplicationCopy> {
  const directory = await mkdtemp(path.join(tmpdir(), 'sample-application-'));
  await cp(sampleApplication, directory, { recursive: true });
  return {
    directory,
    write: (file, content) => writeFile(path.join(directory, file), content),
    remove: () => rm(directory, { recursive: true, force: true })
  };
}

/** 示例应用的一行里由用户写的列。 */
export interface SampleNote {
  readonly id: string;
  readonly title: string;
  readonly scope: string;
}
/** 一台设备推上来的一批改动：新增的行、改了标题的行、删掉的行。 */
export interface SampleNoteBatch {
  readonly inserts?: readonly SampleNote[];
  readonly updates?: readonly Pick<SampleNote, 'id' | 'title'>[];
  readonly deletes?: readonly SampleNote[];
}

let localId = 0;

/**
 * 示例应用的一批改动经平台的推送入口写入时的参数：业务写与源变更一一配对，与客户端推送的形状相同。
 *
 * @param clientId - 设备的客户端编号
 * @param batch - 这一批的增、改、删
 * @returns `rx_mutations()` 的参数，按名称
 */
export function sampleNotesPush(clientId: string, batch: SampleNoteBatch) {
  const at = new Date().toISOString();
  const change = (entityId: string, type: string, patch: object | null, inversePatch: object | null) => ({
    namespace: 'public',
    entity: sampleEntity,
    schema: 'public',
    table: sampleTable,
    entityId,
    type,
    branchId: 'main',
    clientId,
    localId: ++localId,
    createdAt: at,
    updatedAt: at,
    patch,
    inversePatch
  });
  const inserts = (batch.inserts ?? []).map(note => ({ ...note, createdAt: at, updatedAt: at }));
  const updates = (batch.updates ?? []).map(note => ({ ...note, updatedAt: at }));
  const deletes = batch.deletes ?? [];
  const changes = [
    ...inserts.map(row => change(row.id, 'INSERT', row, null)),
    ...updates.map(row => change(row.id, 'UPDATE', row, { title: '' })),
    // 删除的前快照是本机删掉的那一行，分区也在里面
    ...deletes.map(({ id, title, scope }) => change(id, 'DELETE', null, { title, scope, rx_bucket: scope }))
  ];
  const writes = (key: 'data' | 'ids', items: readonly unknown[]) =>
    JSON.stringify(items.length ? [{ schema: 'public', table: sampleTable, [key]: items }] : []);
  return {
    p_upserts: writes('data', inserts),
    p_deletes: writes(
      'ids',
      deletes.map(({ id }) => id)
    ),
    p_changes: JSON.stringify(changes),
    p_skip_sync: true,
    p_updates: writes('data', updates),
    p_receipts: true
  };
}

/** 只新增一行的推送，见 {@link sampleNotesPush}。 */
export const sampleNotePush = (clientId: string, note: SampleNote) => sampleNotesPush(clientId, { inserts: [note] });

/** 示例应用的一行，标识是新的。 */
export const sampleNote = (title: string, scope: string): SampleNote => ({ id: randomUUID(), title, scope });
