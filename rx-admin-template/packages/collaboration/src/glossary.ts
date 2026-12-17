/**
 * 术语表常量（ADMIN-US-228）：与契约 C07 的词汇逐行对应——每个概念一个中文词、一个英文词、若干停用的旧说法，
 * 以及允许的固定搭配；另有分支状态与变更请求状态的固定词。停用词门禁（`messages.spec.ts`、三端 `workbench-i18n.spec.ts`
 * 与 e2e 走查）都从这里取。
 *
 * @remarks
 * 判定按「停用说法 + 允许的固定搭配」：文本里出现某个停用说法，且这一处不落在任何一个允许的固定搭配里，即为违规。
 * D-25 之后指称这份数据的只有「工作台」（Workbench）：「空间」「团队空间」「工作区」与「直接推送」「同步中心」都停用；
 * 「团队」只允许出现在「团队分支」里，「空间」只允许出现在「命名空间」里；「同步」只允许出现在「同步中」「未同步」里。
 */

/** 一个概念。 */
export interface GlossaryTerm {
  /** 中文用户词 */
  readonly zh: string;
  /** 英文用户词 */
  readonly en: string;
  /** 停用的中文旧说法 */
  readonly retiredZh: readonly string[];
  /** 停用的英文旧说法（按词匹配，不区分大小写） */
  readonly retiredEn: readonly string[];
}

/** C07 的词汇表。 */
export const glossary: readonly GlossaryTerm[] = [
  { zh: '工作台', en: 'Workbench', retiredZh: ['空间', '团队', '工作区'], retiredEn: ['space', 'team', 'workspace'] },
  { zh: '主干', en: 'Main', retiredZh: ['共享数据', '共享分支'], retiredEn: ['shared data', 'shared branch'] },
  { zh: '分支', en: 'Branch', retiredZh: ['任务', '开始修改'], retiredEn: ['task'] },
  { zh: '修改', en: 'Changes', retiredZh: ['已保存未提交', '已提交未同步', '草稿'], retiredEn: ['draft'] },
  { zh: '版本', en: 'Version', retiredZh: ['提交'], retiredEn: ['commit'] },
  { zh: '推送', en: 'Push', retiredZh: ['同步', '直接推送'], retiredEn: ['sync', 'direct push'] },
  { zh: '拉取', en: 'Pull', retiredZh: ['拉取远端版本', '刷新团队状态'], retiredEn: [] },
  { zh: '送审', en: 'Submit for review', retiredZh: ['创建 PR', '请求审核'], retiredEn: [] },
  { zh: '变更请求', en: 'Change request', retiredZh: ['PR'], retiredEn: ['pull request', 'PR'] },
  { zh: '合并预览', en: 'Merge preview', retiredZh: ['候选'], retiredEn: ['candidate'] },
  { zh: '退回修改', en: 'Send back', retiredZh: ['要求修改'], retiredEn: ['request changes'] },
  {
    zh: '主干保护',
    en: 'Branch protection for main',
    retiredZh: ['审批策略', '免审批'],
    retiredEn: ['approval policy']
  },
  { zh: '合并权', en: 'Merge permission', retiredZh: ['发布权', '合并到共享数据', '编辑与提交'], retiredEn: [] },
  { zh: '需要处理', en: 'Needs attention', retiredZh: ['待确认请求'], retiredEn: [] },
  { zh: '我的修改', en: 'My changes', retiredZh: ['同步中心'], retiredEn: ['sync center'] }
];

/**
 * 允许的固定搭配：停用说法落在这些词里不算违规（「命名空间」是实体的命名空间，「存储空间」是此设备的存储容量，都不指这份数据）。
 */
export const allowedPhrasesZh: readonly string[] = ['团队分支', '命名空间', '存储空间', '同步中', '未同步'];

/** 英文的允许搭配。 */
export const allowedPhrasesEn: readonly string[] = ['team branch', 'storage space', 'syncing', 'not synced'];

/** 主干保护的三档（C12「主干保护与一键合并」）：中文与英文的档名各只有这三个。 */
export const protectionLevelWords: Readonly<Record<'none' | 'review' | 'stages', { zh: string; en: string }>> =
  Object.freeze({
    none: { zh: '无需审核', en: 'No review required' },
    review: { zh: '需要审核', en: 'Review required' },
    stages: { zh: '多级审批', en: 'Multi-stage approval' }
  });

/**
 * 分支状态的六个固定词（C09）：「仅在此设备」只作分支状态，不修饰修改。被接替的分支叫「已被接替」（ADMIN-US-228 AC#2，英文 Superseded，
 * ADMIN-US-256）。
 */
export const branchStateWords: readonly string[] = ['仅在此设备', '已推送', '审核中', '已合并', '已被接替', '已归档'];

/** 变更请求状态的四个固定词（C07）。 */
export const changeRequestStateWords: readonly string[] = ['未送审', '审核中', '已关闭', '已合并'];

/**
 * 订单入口的用词（ADMIN-US-284 技术笔记，契约 C14「订单：服务端优先」）：订单页的推送与拉取与工作台的推送区分开，入口旁常驻一句写明
 * 直接生效、不经变更请求。订单页的两个按钮与这句说明取这里的中文，英文与词条表一致。
 */
export const orderWords: Readonly<Record<'push' | 'pull' | 'direct', { zh: string; en: string }>> = Object.freeze({
  push: { zh: '推送订单', en: 'Push orders' },
  pull: { zh: '拉取订单', en: 'Pull orders' },
  direct: { zh: '直接生效，不经变更请求', en: 'Applies directly, no change request' }
});

/** 修改在本机的标识（ADMIN-US-228 AC#2）：只有这一种写法，后面可以接说明。 */
export const unpushedLabelZh = '未推送 {v0} 项，只存在于此设备';

/** 一处用词不合约定的词条：哪条，违反哪一条。 */
export interface WordingHit {
  readonly key: string;
  readonly rule: 'device-only-not-branch' | 'unpushed-label';
}

/** 带条数的「未推送 n 项」与「只在此设备」两种说法（{@link wordingHits}）。 */
const unpushedCount = /未推送 ?\{v\d+\} ?项/;
const deviceOnly = /只(存在于|在)此设备/;

/**
 * 核对词条目录里两处只允许一种用法的说法（ADMIN-US-228 AC#2）：「仅在此设备」只作分支状态（词条就是这个状态词，或在写分支）；
 * 带条数的「未推送 n 项」又写明只在此设备的修改标识只有 {@link unpushedLabelZh} 一种写法（不带条数的说明句不在此列）。
 *
 * @param keys - 词条目录的中文键
 * @returns 每一条违规
 */
export function wordingHits(keys: readonly string[]): WordingHit[] {
  return keys.flatMap((key): WordingHit[] => {
    if (key.includes('仅在此设备') && key !== '仅在此设备' && !key.includes('分支'))
      return [{ key, rule: 'device-only-not-branch' }];
    if (unpushedCount.test(key) && deviceOnly.test(key) && !key.startsWith(unpushedLabelZh))
      return [{ key, rule: 'unpushed-label' }];
    return [];
  });
}

/** 一处违规：哪个停用说法，在文本的哪个位置。 */
export interface RetiredTermHit {
  readonly retired: string;
  readonly index: number;
}

/**
 * 找出中文文本里的停用说法（去掉落在允许搭配里的那些）。
 *
 * @param text - 文本
 * @returns 每一处违规
 */
export function retiredTermsZh(text: string): RetiredTermHit[] {
  const allowed = coveredRanges(text, allowedPhrasesZh);
  return glossary.flatMap(term =>
    term.retiredZh.flatMap(retired =>
      occurrences(text, retired)
        .filter(index => !covered(allowed, index, retired.length))
        .map(index => ({ retired, index }))
    )
  );
}

/**
 * 找出英文文本里的停用说法（按词边界、不区分大小写，去掉落在允许搭配里的那些）。
 *
 * @param text - 文本
 * @returns 每一处违规
 */
export function retiredTermsEn(text: string): RetiredTermHit[] {
  const lower = text.toLowerCase();
  const allowed = coveredRanges(lower, allowedPhrasesEn);
  return glossary.flatMap(term =>
    term.retiredEn.flatMap(retired => {
      const pattern = new RegExp(`\\b${escape(retired.toLowerCase())}s?\\b`, 'g');
      return [...lower.matchAll(pattern)]
        .filter(match => !covered(allowed, match.index, match[0].length))
        .map(match => ({ retired, index: match.index }));
    })
  );
}

function occurrences(text: string, needle: string): number[] {
  const found: number[] = [];
  for (let index = text.indexOf(needle); index !== -1; index = text.indexOf(needle, index + 1)) found.push(index);
  return found;
}

function coveredRanges(text: string, phrases: readonly string[]): [number, number][] {
  return phrases.flatMap(phrase =>
    occurrences(text, phrase).map(index => [index, index + phrase.length] as [number, number])
  );
}

function covered(ranges: readonly [number, number][], index: number, length: number): boolean {
  return ranges.some(([start, end]) => index >= start && index + length <= end);
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
