/**
 * 主干保护的三档与审批阶段的对应（契约 C12「主干保护与一键合并」、ADMIN-US-243）：档位由阶段配置唯一推导，不加列、不做数据迁移。
 *
 * @remarks
 * 零个阶段是无需审核；恰好一个阶段且与规范阶段逐项相同是需要审核；其余都是多级审批。只有一个阶段但要 2 人批准、指定了审核人，
 * 或阶段名、标识与规范阶段不同的单阶段，也归多级审批——保存时不会被改写成规范阶段，变更请求页按 `stage.name` 显示的阶段名因此与「主干保护」页一致。
 * 受邀人的默认角色（ADMIN-US-245）、可信初始化的初始档与一步送审的主动作判定都复用这两个函数，不各写一份判定。
 * 放在 `src/` 而不是 `client/`：服务端也要引用它。
 */
import type { Stage } from './model.js';

/** 主干保护的三档：无需审核（零个审批阶段）、需要审核（一个规范阶段）、多级审批（其余）。 */
export type ProtectionLevel = 'none' | 'review' | 'staged';

/**
 * 「需要审核」一档的规范阶段：标识 `review`、阶段名「审核」、1 人批准、不指定审核人、没有前置。
 * 与 `server/engine.ts` 的 `bootstrap()` 写下的默认策略逐字相同；零个阶段时服务端只接受阶段标识为 `review` 的批准，
 * 界面也以它为缺省值，所以标识要保留。
 */
const reviewStage: Readonly<Stage> = Object.freeze({
  id: 'review',
  name: '审核',
  minimum: 1,
  reviewers: [],
  after: []
});

/**
 * 反向的档位到阶段：无需审核给空数组，需要审核给规范阶段（每次一份新的拷贝）。多级审批没有规范形态，用表单里的阶段，
 * 不经这个函数。
 *
 * @param level - 无需审核或需要审核
 * @returns 阶段配置
 */
export function stagesFor(level: Exclude<ProtectionLevel, 'staged'>): Stage[] {
  return level === 'none' ? [] : [structuredClone(reviewStage) as Stage];
}

/**
 * 由阶段配置推导主干保护的档位。
 *
 * @param stages - 审批策略的阶段
 * @returns 无需审核、需要审核或多级审批
 */
export function protectionOf(stages: readonly Stage[]): ProtectionLevel {
  if (stages.length === 0) return 'none';
  if (stages.length > 1) return 'staged';
  const [stage] = stages;
  const canonical =
    stage.id === reviewStage.id &&
    stage.name === reviewStage.name &&
    stage.minimum === reviewStage.minimum &&
    stage.reviewers.length === 0 &&
    stage.after.length === 0;
  return canonical ? 'review' : 'staged';
}
