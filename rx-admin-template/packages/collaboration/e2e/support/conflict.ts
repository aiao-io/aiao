import type { Page } from '@playwright/test';
import { diffRecords } from '../../src/changes.js';
import type { Records } from '../../src/model.js';
import { act, exchangeCommit, state } from './api.js';
import { pullRevision } from './platform.js';
import type { StackKeys, WorkspaceKey } from './types.js';

/** 冲突基线里的一个参与者：页面里登录的账号。 */
interface Actor {
  page: Page;
  id: string;
}
/** 冲突基线用到的三个角色：作者（编辑者）、合并者与审核者。 */
export interface ConflictActors {
  editor: Actor;
  merger: Actor;
  reviewer: Actor;
}
/** 冲突基线的结果：共享数据里那条记录、编辑者的变更请求，以及合并者合并之后的主干头。 */
export interface ConflictBaseline {
  recordId: string;
  /** 编辑者的变更请求（PR）：标识、标题与任务。 */
  pr: { id: string; title: string; taskId: string; source: string };
  /** 合并者的修改合并之后的主干头（编辑者的变更请求以它为目标）。 */
  head: string;
  /** 三方各自的取值：起点、编辑者（来源）、合并者（目标）。 */
  values: { base: Records[string]; editor: Records[string]; merger: Records[string] };
}

/**
 * 以作者身份把一组记录从 `before` 改成 `after`：建任务（分支）、上传一个版本、建变更请求并请求审核。返回任务头（版本 ID）。
 * 命令都经命令入口，与界面上的「同步」「创建 PR」同一条写路径。
 */
async function branch(
  actor: Actor,
  workspace: WorkspaceKey,
  id: string,
  title: string,
  head: string,
  before: Records,
  after: Records
) {
  await act(actor.page, workspace, { type: 'task', id, name: title, expectedHead: head });
  const commit = `commit-${id}`;
  await act(actor.page, workspace, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [
      exchangeCommit(
        commit,
        head,
        actor.id,
        title,
        diffRecords(before, after, () => 'assets')
      )
    ]
  });
  await act(actor.page, workspace, { type: 'pr', id, taskId: id, title, description: '', target: 'shared' });
  await act(actor.page, workspace, {
    type: 'pr_state',
    prId: id,
    status: 'review',
    expectedRevision: await pullRevision(actor.page, workspace, id)
  });
  return commit;
}
/** 生成合并预览（不带冲突选择）、审核者批准、合并者合并到共享数据；返回合并后的主干头。 */
async function approveAndMerge(actors: ConflictActors, stack: StackKeys, workspace: WorkspaceKey, prId: string) {
  const before = await state(actors.merger.page, stack, workspace);
  const pr = before.prs.find(item => item.id === prId)!;
  const source = before.tasks.find(item => item.id === pr.taskId)!.head;
  const candidate = await act(actors.merger.page, workspace, {
    type: 'candidate',
    prId,
    expectedRevision: pr.revision,
    resolutions: []
  });
  await act(actors.reviewer.page, workspace, {
    type: 'review',
    prId,
    candidateId: candidate['candidateId'],
    expectedSource: source,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  await act(actors.merger.page, workspace, {
    type: 'merge',
    prId,
    candidateId: candidate['candidateId'],
    expectedSource: source,
    expectedTarget: before.head
  });
  return (await state(actors.merger.page, stack, workspace)).head;
}

/**
 * 冲突基线（ADMIN-US-225 AC#4、AC#5）：需要审核的空间里，先由合并者把一条资产合并进共享数据作为共同起点；编辑者与合并者
 * 各自在自己的任务上改这条记录——「状态」改成不同的值（同一字段冲突），另各改一个不同的字段（编辑者改购入价、合并者改名称）；
 * 合并者的修改先合并进共享数据。编辑者的变更请求停在「待审核」、还没有合并预览，三方合并预览里恰有一处冲突。
 */
export async function prepareConflict(
  actors: ConflictActors,
  stack: StackKeys,
  workspace: WorkspaceKey,
  suffix: string
): Promise<ConflictBaseline> {
  const recordId = `asset-${suffix}`;
  // 资产的「分类」关联不可为空：共同起点里同时登记一个分类
  const categoryId = `category-${suffix}`;
  const category = { entity: 'AssetCategory', fields: { name: `基线分类-${suffix}` } };
  const base = {
    entity: 'Asset',
    fields: { name: `基线资产-${suffix}`, status: '在用', purchasePrice: 100, categoryId }
  };
  const editor = { entity: 'Asset', fields: { ...base.fields, status: '维修中', purchasePrice: 250 } };
  const merger = { entity: 'Asset', fields: { ...base.fields, status: '闲置', name: `基线资产-${suffix}（已盘点）` } };
  const root = (await state(actors.merger.page, stack, workspace)).head;
  await branch(
    actors.merger,
    workspace,
    `seed-${suffix}`,
    '登记基线资产',
    root,
    {},
    {
      [categoryId]: category,
      [recordId]: base
    }
  );
  const start = await approveAndMerge(actors, stack, workspace, `seed-${suffix}`);
  const prId = `edit-${suffix}`;
  const title = `编辑者调整-${suffix.slice(0, 8)}`;
  const source = await branch(
    actors.editor,
    workspace,
    prId,
    title,
    start,
    { [recordId]: base },
    { [recordId]: editor }
  );
  await branch(
    actors.merger,
    workspace,
    `merge-${suffix}`,
    '合并者盘点',
    start,
    { [recordId]: base },
    { [recordId]: merger }
  );
  const head = await approveAndMerge(actors, stack, workspace, `merge-${suffix}`);
  return { recordId, pr: { id: prId, title, taskId: prId, source }, head, values: { base, editor, merger } };
}
