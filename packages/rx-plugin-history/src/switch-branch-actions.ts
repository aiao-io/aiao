import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxError,
  AiaoRxSync,
  changePositionOf,
  EntityStaticType,
  getAiaoRxChangeKey,
  SwitchVersionActions
} from '@aiao/rx';
import { find_switch_branch_step, forkPointOf } from './find-switch-branch-step.js';
import { logs_every_cascade, type ReplayedRange, type SyncRecordReader } from './logged-cascades.js';
import { net_switch_actions, type SwitchSegment } from './switch-net-actions.js';
import type { FindSwitchMetadata } from './switch-net-references.js';
import { undone_refusals } from './undone-refusals.js';
import { VersionManager } from './VersionManager.js';
/**
 * 计算切换分支所需的操作
 * @param version
 * @param branchId 要切换到的分支ID
 * @param fromBranchId 从哪条分支切过去，缺省是主检出位激活的那一条；挂在可写检出位上时传那套表持有的分支（US-314 B2.2）
 * @returns 返回切换分支所需的操作序列
 */
export const switch_branch_actions = async (version: VersionManager, branchId: string, fromBranchId?: string) => {
  const { adapter, branchRepository, changeRepository } = await version.getLocalRepositories();
  return compute_switch_branch_actions(
    {
      branchRepository,
      changeRepository,
      syncRepository: adapter.getRepository(AiaoRxSync),
      findMetadata: (entity, namespace) => version.rx.schemaManager.getEntityMetadata(entity, namespace)
    },
    branchId,
    fromBranchId
  );
};

/**
 * 算切换分支所需操作要用到的最小仓库能力。
 *
 * @remarks
 * 与 {@link BranchChangeReader} 同一个理由写成结构化接口：本地仓库与事务执行器给出的
 * `IRepository` 都接得住，两边的 `find` 入参本就是同一个类型。
 */
export interface SwitchBranchActionReaders {
  /** 读分支行 */
  readonly branchRepository: {
    /**
     * 按条件查分支
     *
     * @param options - 查询选项
     * @returns 命中的分支行
     */
    find(options: EntityStaticType<typeof AiaoRxBranch, 'findOptions'>): Promise<AiaoRxBranch[]>;
  };

  /** 读变更行；见 {@link BranchChangeReader} */
  readonly changeRepository: BranchChangeReader;

  /** 读同步记录：拉取不记变更日志，要靠它看出这期间拉取过没有 */
  readonly syncRepository: SyncRecordReader;

  /** 取实体元数据：净变化里要认外键 */
  readonly findMetadata: FindSwitchMetadata;
}

/** 只读分支与变更的调用方（对比、合并）要的那部分：它们不做净变化，用不到元数据与同步记录 */
export type BranchReaders = Pick<SwitchBranchActionReaders, 'branchRepository' | 'changeRepository'>;

/**
 * 用给定的仓库算「从当前 active 分支切到 `branchId`」要落的增删改——
 * {@link switch_branch_actions} 的本体。
 *
 * @param readers - 见 {@link SwitchBranchActionReaders}
 * @param branchId - 要切换到的分支 id
 * @param fromBranchId - 起点分支；不给就是主检出位激活的那一条
 * @returns 切换分支所需的操作序列，只含净变化（见 {@link net_switch_actions}）
 *
 * @remarks
 * 拆出来是给 `@aiao/rx-plugin-working-tree` 的物化屏障用的：屏障要先把来源分支的投影撤掉，
 * 再铺目标分支的快照，而它跑在 `switchBranch` 的 `prepare` 里，手上只有事务执行器的仓库——
 * 绑在适配器上的本地仓库会在同一条连接上等屏障自己那笔事务，死锁。另写一份同义计算，
 * 迟早会在「回滚标记算不算」上与普通切换分叉。
 *
 * 起点不是主检出位那一条的调用方（US-314：挂在可写检出位上的实例，数据是那套表持有的分支）给 `fromBranchId`。
 *
 * @internal
 */
export const compute_switch_branch_actions = async (
  readers: SwitchBranchActionReaders,
  branchId: string,
  fromBranchId?: string
): Promise<SwitchVersionActions> => {
  const { branchRepository, changeRepository, findMetadata } = readers;
  const sourceBranchId = fromBranchId ?? (await activeBranchIdOf(branchRepository));
  const all_branches = await branchRepository.find({
    where: {
      combinator: 'and',
      rules: []
    },
    limit: Number.MAX_SAFE_INTEGER
  });
  const current_branch = all_branches.find(b => b.id === sourceBranchId);
  if (!current_branch) throw new AiaoRxError(`Branch (${sourceBranchId}) not found`);
  const next_branch = all_branches.find(b => b.id === branchId);
  if (!next_branch) throw new AiaoRxError(`Branch (${branchId}) not found`);
  if (current_branch.id === next_branch.id) {
    throw new AiaoRxError('Cannot switch to the same branch');
  }

  const segments = await read_transition_segments(
    changeRepository,
    all_branches,
    await branch_tip_point(changeRepository, current_branch),
    await branch_tip_point(changeRepository, next_branch)
  );
  return {
    ...fold_switch_segments(segments, findMetadata),
    includesCascades: await logs_every_cascade(readers, {
      changes: segments.flatMap(({ changes }) => changes),
      ranges: segments.map(({ range }) => range)
    })
  };
};

/**
 * 主检出位激活的那一条分支的 id。
 *
 * @param branchRepository - 见 {@link SwitchBranchActionReaders.branchRepository}
 * @returns 分支 id
 * @throws {@link AiaoRxError} 一条激活分支都没有时
 */
const activeBranchIdOf = async (branchRepository: SwitchBranchActionReaders['branchRepository']): Promise<string> => {
  const [active] = await branchRepository.find({
    where: {
      combinator: 'and',
      rules: [{ field: 'activated', operator: '=', value: true }]
    },
    limit: 1
  });
  if (!active) throw new AiaoRxError('Current branch not found');
  return active.id;
};

/**
 * 一条分支上的一个变更点：分支行，与停在它的哪条变更上。
 *
 * @internal
 */
export interface BranchPoint {
  /** 分支行 */
  readonly branch: AiaoRxBranch;
  /** 停在哪条变更上；`null` 即停在这条分支的分叉点（它一条自有变更都还没有） */
  readonly changeId: number | null;
}

/**
 * 一条分支当前停在哪：它的 tip。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param branch - 分支行
 * @returns tip 所在的变更点；没有自有变更时停在分叉点
 *
 * @internal
 */
export const branch_tip_point = async (
  changeRepository: BranchChangeReader,
  branch: AiaoRxBranch
): Promise<BranchPoint> => ({
  branch,
  changeId: (await get_branch_max_change(changeRepository, branch.id))?.id ?? null
});

/**
 * 从一个变更点走到另一个变更点要落的增删改。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param branches - **全量**分支行（父链要能走到根）
 * @param from - 起点
 * @param to - 终点
 * @returns 把起点的数据变成终点的数据要落的操作；`patch` 是终点上的值
 *
 * @remarks
 * 切分支（active 分支 tip → 目标分支 tip）与分支对比、合并预览（任意两点）共用这一份：路径由
 * {@link find_switch_branch_step} 算，每一段的变更按方向正向或逆向折叠。另写一份同义计算，迟早会在
 * 「回滚标记算不算」「区间开不开」上与切换分叉，表现为对比说「一样」、切过去却不一样。切分支只多一步：
 * 去掉起点和终点一样的部分（{@link net_switch_actions}）。
 *
 * 正向段折叠出的 `inversePatch` 不是「起点上的值」：同一字段改过两次时，它会被后一条的反向补丁盖掉。
 * 要起点上的值，就反过来再算一次，取那一次的 `patch`。逆向段（撤回来源分支上的变更）折叠出的 `inversePatch`
 * 是起点上的值：撤销插入得到的删除带着删除前的整行，与 DELETE 事件「删除前的完整快照」的契约一致。
 *
 * 只用来比较，不判断级联改动记齐了没有；要写进库的走 {@link compute_switch_branch_actions}。
 *
 * @internal
 */
export const compute_branch_transition_actions = async (
  changeRepository: BranchChangeReader,
  branches: AiaoRxBranch[],
  from: BranchPoint,
  to: BranchPoint
): Promise<SwitchVersionActions> =>
  fold_segments(without_undone_refusals(await read_transition_segments(changeRepository, branches, from, to)));

/** 路径上的一段，连同它在日志里从哪一条起；判断级联改动记齐了没有要用 */
interface TransitionSegment extends SwitchSegment {
  readonly range: ReplayedRange;
}

/** 从一个变更点走到另一个变更点要经过的变更，按走的次序分段。 */
const read_transition_segments = async (
  changeRepository: BranchChangeReader,
  branches: AiaoRxBranch[],
  from: BranchPoint,
  to: BranchPoint
): Promise<TransitionSegment[]> => {
  const steps = find_switch_branch_step({
    branches,
    currentBranch: from.branch,
    currentChangeId: from.changeId,
    nextBranch: to.branch,
    nextChangeId: to.changeId
  });

  const segments: TransitionSegment[] = [];
  for (const { branch, fromChangeId, toChangeId } of steps) {
    // 构建查询条件：查询 fromChangeId 和 toChangeId 之间的变更
    // 注意：区间是开区间 (min, max]，不包含起点但包含终点
    // 因为起点代表的状态已经存在，只需要应用之后的变更
    const minId = Math.min(fromChangeId, toChangeId);
    const maxId = Math.max(fromChangeId, toChangeId);

    // 祖先分支上分叉点之前的不算：那些属于父分支的历史
    const after = Math.max(minId, forkPointOf(branch));
    const isBetween = (change: AiaoRxChange): boolean => {
      const position = changePositionOf(change);
      return position > after && position <= maxId;
    };
    const found = await changeRepository.find({
      where: {
        combinator: 'and',
        rules: [
          { field: 'branchId', operator: '=', value: branch.id },
          { field: 'revertChangeId', operator: '=', value: null },
          { field: 'id', operator: '>', value: after },
          // 照抄这一段里的改动、补记在后面的，也算在这一段
          {
            combinator: 'or',
            rules: [
              { field: 'id', operator: '<=', value: maxId },
              { field: 'localId', operator: '<=', value: maxId }
            ]
          }
        ]
      }
    });
    segments.push({
      changes: found.filter(isBetween),
      forward: fromChangeId < toChangeId,
      range: { branchId: branch.id, fromId: after + 1, stray: 'undone' }
    });
  }
  return segments;
};

/** 还没有任何变更的增删改。 */
const createSwitchActions = (): SwitchVersionActions => ({
  deletes: new Map(),
  updates: new Map(),
  inserts: new Map()
});

/**
 * 沿切换路径走一遍要落的增删改，只含净变化
 *
 * @param segments - 路径上的变更，按走的次序分段
 * @param findMetadata - 取实体元数据
 * @returns 切换分支真正写进业务表的操作
 *
 * @remarks
 * 导出给 `@aiao/rx-plugin-sync`：推送被拒之后，没停在上面的分支也要在日志里补一条，补之前得知道切过去看到的是什么。
 *
 * @internal
 */
export const fold_switch_segments = (
  segments: readonly SwitchSegment[],
  findMetadata: FindSwitchMetadata
): SwitchVersionActions => {
  const effective = without_undone_refusals(segments);
  return net_switch_actions(fold_segments(effective), effective, findMetadata);
};

/** 去掉没有生效的删除，见 `undone-refusals.ts`；往回撤的几段连成一条线，往前做的几段是另一条 */
const without_undone_refusals = (segments: readonly SwitchSegment[]): readonly SwitchSegment[] => {
  const undoneAlong = (isForward: boolean): ReadonlySet<AiaoRxChange> =>
    undone_refusals(segments.filter(({ forward }) => forward === isForward).flatMap(({ changes }) => changes));
  const undone = new Set([...undoneAlong(true), ...undoneAlong(false)]);
  if (undone.size === 0) return segments;
  return segments.map(({ changes, forward }) => ({ changes: changes.filter(change => !undone.has(change)), forward }));
};

/** 把每一段的变更按方向折叠到一起。 */
const fold_segments = (segments: readonly SwitchSegment[]): SwitchVersionActions =>
  segments.reduce<SwitchVersionActions>(
    (actions, { changes, forward }) => get_switch_version_actions(changes, forward, actions),
    createSwitchActions()
  );

/**
 * 把一串变更折叠成切换版本要落的增删改。
 *
 * @param changes - 需要计算的变更；按 `id` 排序，正向从小到大、逆向从大到小
 * @param isPatch - `true` 正向应用 `patch`，`false` 逆向应用 `inversePatch`
 * @param actions - 叠加到的已有结果；缺省新建
 * @returns 折叠后的增删改
 *
 * @remarks
 * 导出给 `@aiao/rx-plugin-working-tree` 的只读检出位：提交视图把提交里的变更单元编好号交给这里逆向折叠，
 * 与切分支、对比用同一份规则。
 *
 * 结果不带 `includesCascades`：只看这几条变更，说不出数据库的级联改动记齐了没有。要写进库的由调用方判断，
 * 见 {@link logs_every_cascade}。
 *
 * @internal
 */
export const get_switch_version_actions = (
  changes: AiaoRxChange[],
  isPatch: boolean,
  actions: SwitchVersionActions = createSwitchActions()
): SwitchVersionActions => {
  if (isPatch) {
    const need_changes = [...changes].sort((a, b) => a.id - b.id);
    for (const change of need_changes) {
      const changeKey = getAiaoRxChangeKey(change);
      switch (change.type) {
        case 'INSERT':
          // 浅拷贝：actions 不得持有 change.patch 的引用，否则后续 Object.assign 合并会原地
          // 改写源 change（可能是 EntityManager 缓存实例），污染缓存
          actions.inserts.set(changeKey, {
            patch: { ...change.patch! },
            inversePatch: null
          });
          // 插入写的是整行，更早的修改不再算：那一行是拉取删掉的，日志里没有
          actions.updates.delete(changeKey);
          break;
        case 'UPDATE':
          {
            const existing = actions.inserts.get(changeKey) || actions.updates.get(changeKey);
            if (existing) {
              // 合并补丁：正向补丁累加，反向补丁保持最早的
              if (existing.patch && change.patch) {
                Object.assign(existing.patch, change.patch);
              }
              if (existing.inversePatch === null && change.inversePatch) {
                existing.inversePatch = { ...change.inversePatch };
              } else if (existing.inversePatch && change.inversePatch) {
                Object.assign(existing.inversePatch, change.inversePatch);
              }
            } else {
              actions.updates.set(changeKey, {
                patch: { ...change.patch! },
                inversePatch: { ...change.inversePatch! }
              });
            }
          }
          break;
        case 'DELETE':
          actions.deletes.set(changeKey, {
            patch: null,
            inversePatch: { ...change.inversePatch! }
          });
          actions.inserts.delete(changeKey);
          actions.updates.delete(changeKey);
          break;
      }
    }
  } else {
    const need_changes = [...changes].sort((a, b) => b.id - a.id);
    for (const change of need_changes) {
      const changeKey = getAiaoRxChangeKey(change);
      switch (change.type) {
        case 'INSERT':
          // 浅拷贝的理由同正向分支：actions 不得持有 change 的补丁引用，
          // 否则后续 Object.assign 合并会原地改写源 change（可能是 EntityManager 缓存实例）。
          // 插入之后又改过的行，删除的 inversePatch 是起点上的整行（插入时的值叠上之后各次修改的最终值）：
          // 它就是 DELETE 事件的「删除前的完整快照」，只带插入时的值（含旧的 updatedAt）会被活查询当成迟到的删除丢掉
          actions.deletes.set(changeKey, {
            patch: null,
            inversePatch: { ...change.patch!, ...actions.updates.get(changeKey)?.inversePatch }
          });
          actions.inserts.delete(changeKey);
          actions.updates.delete(changeKey);
          break;
        case 'UPDATE':
          {
            // 同时查 inserts：逆向按 id 降序处理，撤销 DELETE 会先落一条 inserts，
            // 紧接着更早的 UPDATE 必须并进那条 inserts。只查 updates 会让同一实体
            // 同时出现在 inserts 与 updates 两张表里。
            const existing = actions.inserts.get(changeKey) || actions.updates.get(changeKey);
            if (existing) {
              // 反向合并：正向补丁用 inversePatch（越早的越接近终点，后到的覆盖），反向补丁用 patch——
              // 它是起点上的值，降序先到的那条（最后一次修改）为准，更早的只补它没有的字段
              if (existing.patch && change.inversePatch) {
                Object.assign(existing.patch, change.inversePatch);
              }
              if (existing.inversePatch && change.patch) {
                existing.inversePatch = { ...change.patch, ...existing.inversePatch };
              }
            } else {
              actions.updates.set(changeKey, {
                patch: { ...change.inversePatch! },
                inversePatch: { ...change.patch! }
              });
            }
          }
          break;
        case 'DELETE':
          actions.inserts.set(changeKey, {
            patch: { ...change.inversePatch! },
            inversePatch: null
          });
          // 插回去的是删除前的整行，删除之后的修改不再算：行又有了却没有插入，是拉取带回来的，日志里没有
          actions.updates.delete(changeKey);
          break;
      }
    }
  }
  return actions;
};

/**
 * 读一条分支 tip 所需要的最小仓库能力。
 *
 * @remarks
 * 写成结构化的最小接口而不是直接用本地仓库类型，是为了让 {@link get_branch_max_change}
 * 同时接得住事务执行器给出的 `IRepository<typeof AiaoRxChange>`——`enable-migration.ts`
 * 跑在事务里，拿不到本地仓库。两边的 `find` 入参本就是同一个类型
 * （`AiaoRxChangeStaticTypes['findOptions']`），所以这不是放宽，只是把已有的共同点写出来。
 */
export interface BranchChangeReader {
  /**
   * 按条件查变更
   *
   * @param options - 查询选项
   * @returns 命中的变更行
   */
  find(options: EntityStaticType<typeof AiaoRxChange, 'findOptions'>): Promise<AiaoRxChange[]>;
}

/**
 * 读一条分支当前的 tip：它自己那些未被回滚的变更里 id 最大的那条。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param branchId - 分支 id
 * @returns tip 变更行；该分支一条自有变更都没有时为 `undefined`（调用方据此退回分叉点）
 *
 * @remarks
 * 导出是给 `enable-migration.ts` 复用的：「一条分支现在停在哪」这一问必须全局只有一个
 * 答案（research.md R11）。迁移期另写一条同义查询，迟早会在「回滚标记算不算」
 * 或「排序列是哪一个」上与切换路径分叉，表现为迁移放行了一条 `switchBranch` 走不通的分支。
 *
 * @internal
 */
export const get_branch_max_change = async (
  changeRepository: BranchChangeReader,
  branchId: string
): Promise<AiaoRxChange | undefined> => {
  const changes = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: '=', value: branchId },
        { field: 'revertChangeId', operator: '=', value: null }
      ]
    },
    orderBy: [{ field: 'id', sort: 'desc' }],
    limit: 1
  });
  return changes[0];
};
