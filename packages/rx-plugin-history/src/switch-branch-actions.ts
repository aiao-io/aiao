import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxError,
  EntityStaticType,
  getAiaoRxChangeKey,
  SwitchVersionActions
} from '@aiao/rx';
import { find_branch_path_to_root, find_switch_branch_step, forkPointOf } from './find-switch-branch-step.js';
import { is_rejected_change, type LineageSegment, read_rejected_lineage } from './rejected-changes.js';
import { VersionManager } from './VersionManager.js';
/**
 * 计算切换分支所需的操作
 * @param version
 * @param branchId 要切换到的分支ID
 * @param fromBranchId 从哪条分支切过去，缺省是主检出位激活的那一条；挂在可写检出位上时传那套表持有的分支（US-314 B2.2）
 * @returns 返回切换分支所需的操作序列
 */
export const switch_branch_actions = async (version: VersionManager, branchId: string, fromBranchId?: string) =>
  compute_switch_branch_actions(await version.getLocalRepositories(), branchId, fromBranchId);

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
}

/**
 * 用给定的仓库算「从当前 active 分支切到 `branchId`」要落的增删改——
 * {@link switch_branch_actions} 的本体。
 *
 * @param readers - 见 {@link SwitchBranchActionReaders}
 * @param branchId - 要切换到的分支 id
 * @param fromBranchId - 起点分支；不给就是主检出位激活的那一条
 * @returns 切换分支所需的操作序列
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
  const { branchRepository, changeRepository } = readers;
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

  // 起点取日志的末尾，不是 tip：排在 tip 之后的只剩被拒的，其中本机没有对齐的那些要在离开时撤掉
  const logEnd = await find_last_change(changeRepository, current_branch.id, []);
  return compute_branch_transition_actions(
    changeRepository,
    all_branches,
    { branch: current_branch, changeId: logEnd?.id ?? null },
    await branch_tip_point(changeRepository, next_branch),
    { clearLeftovers: true }
  );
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
 * {@link compute_branch_transition_actions} 的选项
 *
 * @internal
 */
export interface BranchTransitionOptions {
  /**
   * 起点的数据就是业务表现在的样子（切分支）：推送被拒、本机却没有对齐的那些改动，退回去时一并撤掉。
   * 对比与预览不看业务表，缺省不撤
   */
  readonly clearLeftovers?: boolean;
}

/**
 * 从一个变更点走到另一个变更点要落的增删改。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param branches - **全量**分支行（父链要能走到根）
 * @param from - 起点
 * @param to - 终点
 * @param options - 见 {@link BranchTransitionOptions}
 * @returns 把起点的数据变成终点的数据要落的操作；`patch` 是终点上的值
 *
 * @remarks
 * 切分支（active 分支 tip → 目标分支 tip）与分支对比、合并预览（任意两点）共用这一份：路径由
 * {@link find_switch_branch_step} 算，每一段的变更按方向正向或逆向折叠。另写一份同义计算，迟早会在
 * 「回滚标记算不算」「区间开不开」上与切换分叉，表现为对比说「一样」、切过去却不一样。
 *
 * 正向段折叠出的 `inversePatch` 不是「起点上的值」：同一字段改过两次时，它会被后一条的反向补丁盖掉。
 * 要起点上的值，就反过来再算一次，取那一次的 `patch`。逆向段（撤回来源分支上的变更）折叠出的 `inversePatch`
 * 是起点上的值：撤销插入得到的删除带着删除前的整行，与 DELETE 事件「删除前的完整快照」的契约一致。
 *
 * 被远端拒绝的变更两个方向都跳过，后来的改动记下的被拒的值也不写回去，见 `rejected-changes.ts`。
 *
 * @internal
 */
export const compute_branch_transition_actions = async (
  changeRepository: BranchChangeReader,
  branches: AiaoRxBranch[],
  from: BranchPoint,
  to: BranchPoint,
  { clearLeftovers = false }: BranchTransitionOptions = {}
): Promise<SwitchVersionActions> => {
  const steps = find_switch_branch_step({
    branches,
    currentBranch: from.branch,
    currentChangeId: from.changeId,
    nextBranch: to.branch,
    nextChangeId: to.changeId
  });

  const actions: SwitchVersionActions = {
    deletes: new Map(),
    updates: new Map(),
    inserts: new Map()
  };

  for (let i = 0; i < steps.length; i++) {
    const { branch, fromChangeId, toChangeId } = steps[i];
    const is_patch = fromChangeId < toChangeId;
    const is_inverse_patch = fromChangeId > toChangeId;

    // 构建查询条件：查询 fromChangeId 和 toChangeId 之间的变更
    // 注意：区间是开区间 (min, max]，不包含起点但包含终点
    // 因为起点代表的状态已经存在，只需要应用之后的变更
    const minId = Math.min(fromChangeId, toChangeId);
    const maxId = Math.max(fromChangeId, toChangeId);

    const options: EntityStaticType<typeof AiaoRxChange, 'findAllOptions'> = {
      where: {
        combinator: 'and',
        rules: [
          { field: 'branchId', operator: '=', value: branch.id },
          { field: 'id', operator: '>', value: minId },
          { field: 'id', operator: '<=', value: maxId },
          { field: 'revertChangeId', operator: '=', value: null }
        ]
      }
    };

    // 对于子分支，需要额外限制：不处理 branch.fromChangeId 及之前的变更
    // 因为这些变更属于父分支的历史，不属于当前子分支的变更范围
    // 注意：这个限制对 is_patch 和 is_inverse_patch 都适用
    if (branch.fromChangeId) {
      // 已经通过 minId > branch.fromChangeId 限制过了
      // 所以这里不需要额外处理，minId 已经确保大于 branch.fromChangeId
      // 但为了代码清晰，明确检查一下
      if (minId < branch.fromChangeId) {
        options.where.rules.push({ field: 'id', operator: '>', value: branch.fromChangeId });
      }
    }
    const changes = await changeRepository.find(options);
    if (is_inverse_patch) {
      const lineage = lineage_segments(branches, branch, maxId);
      inverse_patch_all(await changes_to_undo(changeRepository, lineage, changes, clearLeftovers), actions);
    } else if (is_patch) {
      patch_all(
        changes.filter(change => !is_rejected_change(change)),
        actions
      );
    }
  }
  return actions;
};

/** 停在 `branch` 的 `changeId` 上时，数据由哪几段变更叠出来：自己这一段在前，往根走 */
const lineage_segments = (branches: AiaoRxBranch[], branch: AiaoRxBranch, changeId: number): LineageSegment[] => {
  const path = find_branch_path_to_root(branch, new Map(branches.map(candidate => [candidate.id, candidate])));
  return path.map(({ id }, index) => ({
    branchId: id,
    upTo: index === 0 ? changeId : forkPointOf(path[index - 1])
  }));
};

/**
 * 逆向一段时真正要退的变更：被拒的不退，留下的不把被拒的值写回去。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param lineage - 这一段所在的谱系
 * @param changes - 这一段的变更
 * @param clearLeftovers - 见 {@link BranchTransitionOptions.clearLeftovers}
 */
const changes_to_undo = async (
  changeRepository: BranchChangeReader,
  lineage: readonly LineageSegment[],
  changes: AiaoRxChange[],
  clearLeftovers: boolean
): Promise<AiaoRxChange[]> => {
  const undoable = clearLeftovers ? changes : changes.filter(change => !is_rejected_change(change));
  if (undoable.length === 0) return [];
  const keys = new Set(undoable.map(change => getAiaoRxChangeKey(change)));
  return (await read_rejected_lineage(changeRepository, lineage, keys)).undoing(undoable, clearLeftovers);
};

/**
 * 应用所有补丁
 * @param changes 需要计算的 changes
 * @param actions 现有的操作结果
 */
const patch_all = (changes: AiaoRxChange[], actions?: SwitchVersionActions) =>
  get_switch_version_actions(changes, true, actions);

/**
 * 反向应用所有补丁
 * @param changes 需要计算的 changes
 * @param actions 现有的操作结果
 */
const inverse_patch_all = (changes: AiaoRxChange[], actions?: SwitchVersionActions) =>
  get_switch_version_actions(changes, false, actions);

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
 * @internal
 */
export const get_switch_version_actions = (
  changes: AiaoRxChange[],
  isPatch: boolean,
  actions: SwitchVersionActions = {
    deletes: new Map(),
    updates: new Map(),
    inserts: new Map()
  }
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
          // 来源分支改过一行、而新建它的那条被拒，退回时只留下一条 updates：整行都在这里了，不能再盖上来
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
          // 重建被改写成修改时（删除被拒，见 `rejected-changes.ts`）已经落了一条 updates：整行都在这里了，不留两份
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
 * 读一条分支当前的 tip：它自己那些算数的变更里 id 最大的那条。撤销了的、被远端拒绝的都不算。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param branchId - 分支 id
 * @returns tip 变更行；该分支一条算数的自有变更都没有时为 `undefined`（调用方据此退回分叉点）
 *
 * @remarks
 * 导出是给 `enable-migration.ts` 复用的：「一条分支现在停在哪」这一问必须全局只有一个
 * 答案（research.md R11）。迁移期另写一条同义查询，迟早会在「回滚标记算不算」
 * 或「排序列是哪一个」上与切换路径分叉，表现为迁移放行了一条 `switchBranch` 走不通的分支。
 *
 * 新分支的分叉点也取它：被拒的那条永远没有远端 id，拿它当分叉点，别的设备看到的就是一条从根上分出来的分支。
 *
 * @internal
 */
export const get_branch_max_change = async (
  changeRepository: BranchChangeReader,
  branchId: string
): Promise<AiaoRxChange | undefined> =>
  find_last_change(changeRepository, branchId, [{ field: 'rejectedAt', operator: '=', value: null }]);

type ChangeRules = EntityStaticType<typeof AiaoRxChange, 'findOptions'>['where']['rules'];

/** 一条分支没撤销的自有变更里最后一条；`rules` 是另加的条件 */
const find_last_change = async (
  changeRepository: BranchChangeReader,
  branchId: string,
  rules: ChangeRules
): Promise<AiaoRxChange | undefined> => {
  const [last] = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: '=', value: branchId },
        { field: 'revertChangeId', operator: '=', value: null },
        ...rules
      ]
    },
    orderBy: [{ field: 'id', sort: 'desc' }],
    limit: 1
  });
  return last;
};
