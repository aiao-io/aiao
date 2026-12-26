/**
 * @fileoverview 一条分支的数据由变更日志里的哪些变更组成。
 */
import { type AiaoRxBranch, type AiaoRxChange, AiaoRxError } from '@aiao/rx';

/** 一条变更在日志里的位置 */
export type ChangePosition = Pick<AiaoRxChange, 'id' | 'branchId'>;

/**
 * 一条分支看得到哪些变更：自己的全看得到，祖先的只到分叉点
 *
 * @remarks
 * 分叉点总是父分支自己的一条变更；没有分叉点，是停在父分支自己的分叉点上：父分支的变更一条都不算，
 * 再往上那条的截止点由父分支的分叉点给出。与 `ownChangeReach` 同一个口径，那一个只算当前分支。
 */
export class BranchReach {
  /** 自己、父分支、再往上，各看得到哪一条为止 */
  readonly #through = new Map<string, number>();
  readonly id: string;

  /** 这条分支与它的全部祖先 */
  get lineage(): readonly string[] {
    return [...this.#through.keys()];
  }

  /**
   * @param branch - 分支行
   * @param branches - 全部分支，按 id
   * @throws {@link AiaoRxError} 父链成环，或指向不存在的分支时
   */
  constructor(branch: AiaoRxBranch, branches: ReadonlyMap<string, AiaoRxBranch>) {
    this.id = branch.id;
    this.#through.set(branch.id, Infinity);
    for (let current = branch; current.parentId;) {
      const parent = branches.get(current.parentId);
      if (!parent || this.#through.has(parent.id)) throw new AiaoRxError(`分支 ${branch.id} 的父链走不到根`);
      this.#through.set(parent.id, current.fromChangeId ?? 0);
      current = parent;
    }
  }

  /** 这条变更在不在这条分支的数据里 */
  sees({ id, branchId }: ChangePosition): boolean {
    return id <= (this.#through.get(branchId!) ?? 0);
  }

  /**
   * 两条分支到哪条变更为止是一样的
   *
   * @param other - 另一条分支
   * @returns 变更 id；没有共同祖先时为 0
   */
  commonWith(other: BranchReach): number {
    const shared = this.lineage.find(id => other.#through.has(id));
    return shared === undefined ? 0 : Math.min(this.#through.get(shared)!, other.#through.get(shared)!);
  }
}
