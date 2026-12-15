/**
 * 团队分支的「查看改动」面板（ADMIN-US-254 AC#1）：同事的一条已推送分支，按实体、记录、字段列出起点到云端分支头的改前与改后（净改动，
 * `CollaborationReader.branchChanges()` 按页读分支自己的版本链），并列出这条分支的版本——说明、作者与时间，先显示最近一页、可继续加载
 * （`CollaborationReader.history()`，每页 50 个）。全部读云端，不把同事的分支导入本机；面板只读，没有编辑、切换、推送与移交入口。
 *
 * testid：面板 `branch-changes-panel`（`data-branch-id`），净改动 `branch-changes-diff`（`data-state` 取 `loading`、`loaded`、`error`），
 * 版本列表 `branch-changes-versions`，每个版本 `branch-changes-version`（`data-version-id`），加载更早 `branch-changes-more`。
 */
import { revertChanges } from '../changes.js';
import type { VersionDiff } from '../derive.js';
import {
  demand,
  type ChangeSet,
  type CommitContent,
  type CommitPage,
  type CommitSummary,
  type Member,
  type Records,
  type SchemaManifest,
  type Task,
  type Value
} from '../model.js';
import { schemaModel } from '../schema.js';
import type { CollaborationController } from './controller.js';
import { diffTable, listRecordDiffs } from './diff-table.js';
import { alert, button, element, modal, modalActions, userElement, withUserContent } from './elements.js';
import { readableError } from './error-text.js';
import { personName, shortId, timeElement, versionLabel, versionTitle } from './format.js';
import { entityText, fieldText } from './labels.js';
import { cellText, type RecordLookup } from './records-view.js';
import { tx } from './translate.js';

/** 面板要的读取与名称。 */
export interface BranchChangesSource {
  /** 分支的云端标识 */
  readonly id: string;
  /** 分支名（用户内容） */
  readonly name: string;
  /** 所有者在界面上的名字 */
  readonly owner: string;
  /** 成员（版本作者的名字） */
  readonly members: readonly Pick<Member, 'id' | 'email'>[];
  /** 当前用户（不在成员列表里时按当前身份写作者） */
  readonly user: { readonly id: string; readonly email: string } | null;
  /** 数据模式清单（记录显示名与字段标签）；还没读到时为 undefined */
  schema(): SchemaManifest | undefined;
  /** 起点到云端分支头的净改动 */
  loadChanges(): Promise<VersionDiff>;
  /** 版本的一页（从新到旧）；`before` 为上一页的游标，第一页为 null */
  loadVersions(before: string | null): Promise<CommitPage>;
}

type BranchReader = Pick<CollaborationController, 'workspace' | 'snapshot' | 'online' | 'user' | 'schema' | 'reader'>;

function readBranch(controller: BranchReader) {
  const { workspace, snapshot } = controller;
  demand(controller.online, 'offline', '当前离线：联网后再试，离线时不会发出请求');
  demand(workspace && snapshot, 'stale', '版本已变化，请刷新后重试');
  return { workspace, shared: { head: snapshot.head, root: snapshot.root } };
}

/** 从已登记分支读取云端版本与净改动。 */
export function branchChangesSource(controller: BranchReader, task: Task): BranchChangesSource {
  const members = controller.snapshot?.members ?? [];
  const user = controller.user;
  const owner =
    members.some(member => member.id === task.ownerId) || user?.id === task.ownerId ?
      personName(members, task.ownerId, user)
    : tx('已离开的成员 {v0}', { v0: shortId(task.ownerId) });
  return {
    id: task.id,
    name: task.name,
    owner,
    members,
    user,
    schema: () => controller.schema(),
    loadChanges: async () => {
      const { workspace, shared } = readBranch(controller);
      return controller.reader.branchChanges(workspace, shared, task);
    },
    loadVersions: async before => {
      const { workspace } = readBranch(controller);
      return controller.reader.history(workspace, { head: task.head, until: task.base }, before ? { before } : {});
    }
  };
}

/** 一个提交中有业务字段变化的记录。 */
export interface BranchChangedRecord {
  readonly id: string;
  readonly entity: string;
  readonly entityLabel: string;
  readonly title: string;
  readonly kind: ChangeSet['operation'];
}

/** 从历史快照读取的实体字段和改动。 */
export interface BranchRecordDetail {
  readonly fields: readonly {
    readonly name: string;
    readonly label: string;
    readonly value: Value;
    readonly text: string;
    readonly relation?: string;
  }[];
  readonly changes: readonly {
    readonly name: string;
    readonly label: string;
    readonly before: string;
    readonly after: string;
  }[];
}

/** 提交中的记录列表，按需格式化单条记录的详情。 */
export interface BranchCommitChanges {
  readonly records: readonly BranchChangedRecord[];
  readonly detail: (id: string) => BranchRecordDetail | undefined;
}

/** 对一笔提交求两个时刻的记录，只遍历改到的记录；关联从各自时刻的快照取值。 */
export function commitChangesRecords(commit: CommitContent, schema: SchemaManifest): BranchCommitChanges {
  const ids = new Set(commit.changes.map(change => change.entityId));
  const after: Records = Object.fromEntries(
    [...ids].filter(id => Object.hasOwn(commit.records, id)).map(id => [id, commit.records[id]])
  );
  const before = revertChanges(structuredClone(after), commit.changes);
  const afterLookup: RecordLookup = id => (Object.hasOwn(commit.records, id) ? commit.records[id] : undefined);
  const beforeLookup: RecordLookup = id => (ids.has(id) ? undefined : afterLookup(id));
  const model = schemaModel(schema);
  const diffs = listRecordDiffs(before, after, schema);
  const byId = new Map(diffs.map(record => [record.id, record]));
  return {
    records: diffs.flatMap(({ id, entity, title, kind }) =>
      kind === 'unchanged' ? [] : [{ id, entity, title, kind, entityLabel: entityText(entity) }]
    ),
    detail: id => {
      const record = byId.get(id);
      if (!record) return undefined;
      const { entity } = record;
      const entityModel = model.entity(entity);
      const source = record.after === null ? before : after;
      const lookup = record.after === null ? beforeLookup : afterLookup;
      const values = source[id].fields;
      const declared = entityModel?.fields.map(field => field.name) ?? [];
      const names = new Set([...declared, ...Object.keys(values)]);
      const label = (field: string) => tx(fieldText(schema, entity, field));
      const fields = [...names]
        .filter(name => Object.hasOwn(values, name) && !entityModel?.system.includes(name))
        .map(name => ({
          name,
          label: label(name),
          value: values[name],
          text: cellText(schema, source, entity, name, values[name], lookup),
          relation: entityModel?.field(name)?.target
        }));
      const changes = record.fields.map(name => ({
        name,
        label: label(name),
        before:
          record.before === null ?
            tx('（不存在）')
          : cellText(schema, before, entity, name, record.before[name], beforeLookup),
        after:
          record.after === null ?
            tx('（不存在）')
          : cellText(schema, after, entity, name, record.after[name], afterLookup)
      }));
      return { fields, changes };
    }
  };
}

/** 一个版本：说明（合并版本写作「合并：〈标题〉」）、作者与时间。 */
function versionItem(source: BranchChangesSource, commit: CommitSummary): HTMLElement {
  const label = versionLabel(commit, source.members, source.user);
  const item = element('li', '', 'flex flex-wrap items-baseline gap-x-2 text-sm', true);
  item.dataset['testid'] = 'branch-changes-version';
  item.dataset['versionId'] = commit.id;
  item.append(
    versionTitle(label),
    element('span', ` · ${label.role} `, 'text-base-content/70', true),
    userElement('span', label.person),
    element('span', ' · ', 'text-base-content/70', true),
    timeElement(commit.createdAt)
  );
  return item;
}

/** 净改动区：读完之前写明正在读取，读完是差异表，失败时写明原因。 */
async function fillChanges(source: BranchChangesSource, node: HTMLElement): Promise<void> {
  try {
    const diff = await source.loadChanges();
    const schema = source.schema();
    node.replaceChildren();
    node.dataset['state'] = 'loaded';
    node.append(
      schema ?
        diffTable(diff.before, diff.after, schema, { key: `branch-changes:${source.id}`, columns: ['改前', '改后'] })
      : element('p', '正在读取数据模式', 'text-sm text-base-content/70')
    );
  } catch (error) {
    node.replaceChildren(alert(readableError(error).message, 'warning'));
    node.dataset['state'] = 'error';
  }
}

/** 版本区：先读最近一页，还有更早的时给出「加载更早的版本」，按上一页的游标接着读。 */
async function fillVersions(source: BranchChangesSource, list: HTMLElement, more: HTMLElement): Promise<void> {
  let before: string | null = null;
  const load = async () => {
    try {
      const page = await source.loadVersions(before);
      list.append(...page.commits.map(commit => versionItem(source, commit)));
      before = page.nextBefore;
      more.replaceChildren();
      if (!list.childElementCount) more.append(element('p', '这条分支还没有版本', 'text-sm text-base-content/70'));
      if (before !== null)
        more.append(
          button('加载更早的版本', () => load(), false, { tone: 'ghost', size: 'xs', testid: 'branch-changes-more' })
        );
    } catch (error) {
      more.replaceChildren(alert(readableError(error).message, 'warning'));
    }
  };
  await load();
}

/**
 * 打开「查看改动」面板（`branch-changes-panel`）：上面是净改动，下面是版本列表，只有「关闭」一个动作。
 *
 * @param source - 分支的名称、所有者与两项读取
 */
export function branchChangesPanel(source: BranchChangesSource): void {
  const { dialog, box, close } = modal('查看改动', { icon: 'git-compare', wide: true });
  dialog.dataset['testid'] = 'branch-changes-panel';
  dialog.dataset['branchId'] = source.id;
  const heading = withUserContent(
    '分支「{v0}」，所有者 {v1}',
    { v0: source.name, v1: source.owner },
    ['v0', 'v1'],
    'text-sm text-base-content/80'
  );
  const changes = element('section', '', 'space-y-2');
  changes.dataset['testid'] = 'branch-changes-diff';
  changes.dataset['state'] = 'loading';
  changes.append(element('p', '正在读取这条分支的改动', 'text-sm text-base-content/70'));
  const versions = element('section', '', 'space-y-2');
  versions.dataset['testid'] = 'branch-changes-versions';
  const list = element('ol', '', 'space-y-1');
  const more = element('div', '');
  versions.append(element('h3', '版本', 'text-sm font-semibold'), list, more);
  const shut = button('关闭', close, false, { tone: 'ghost' });
  shut.dataset['action'] = 'close';
  box.append(heading, element('h3', '改动', 'text-sm font-semibold'), changes, versions, modalActions(shut));
  dialog.showModal();
  shut.focus();
  void fillChanges(source, changes);
  void fillVersions(source, list, more);
}
