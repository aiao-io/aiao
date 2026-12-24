/**
 * @fileoverview 命令的两族（ADMIN-US-290 阶段 E2，构建计划 T11、X6、X16、X26）：走平台的 13 种与留在 Admin 命令入口的 16 种，写审计的动作，
 * 回执在哪一边，以及平台命令与 `meta.admin.type` 的对照。
 *
 * `team-commands/` 是浏览器、命令入口与测试共用的翻译（X19）：都是纯函数，只用 Web Crypto，不导入 `server/`，也不在运行时导入平台包。
 */
import { memberActions, type Command } from '../model.js';

/** 经平台引擎执行的十三种命令，按命令入口的顺序。 */
export const teamCommandTypes = Object.freeze([
  'upload',
  'pr',
  'submit',
  'merge_branch',
  'pr_state',
  'candidate',
  'review',
  'dismiss',
  'merge',
  'approve_merge',
  'auto_merge',
  'policy',
  'schema'
] as const);
/** 经平台引擎执行的命令类型。 */
export type TeamCommandType = (typeof teamCommandTypes)[number];
/** 经平台引擎执行的命令。 */
export type TeamCommand = Extract<Command, { type: TeamCommandType }>;

/** 只在 Admin 命令入口执行的命令类型。 */
export type AdminCommandType = Exclude<Command['type'], TeamCommandType>;
/** 只在 Admin 命令入口执行的命令。 */
export type AdminCommand = Extract<Command, { type: AdminCommandType }>;
/** 只在 Admin 命令入口执行的十六种命令，按命令入口的顺序。 */
export const adminCommandTypes: readonly AdminCommandType[] = Object.freeze([
  'task',
  'fork',
  'succeed',
  'rename_task',
  'archive_task',
  'restore_task',
  'delete_task',
  'transfer_task',
  'answer_transfer',
  'cancel_transfer',
  'thread',
  'reply',
  'edit_comment',
  'resolve_thread',
  'subscribe',
  'read_notice'
] as const);

/**
 * 这种命令是不是经平台引擎执行。
 *
 * @param type - 命令类型
 * @returns 是走平台的十三种之一时为 true
 */
export const isTeamCommandType = (type: string): type is TeamCommandType =>
  (teamCommandTypes as readonly string[]).includes(type);

/**
 * 不写审计的命令（ADMIN-US-259）：订阅与标记通知已读是个人行为，没有追责价值；引擎照常写回执、推进修订号与写通知，只是不追加审计。
 */
export const unauditedCommands: readonly Command['type'][] = Object.freeze(['subscribe', 'read_notice'] as const);
/**
 * 不经命令产生的审计动作（ADMIN-US-259）：可信初始化（`engine.ts` 的 `bootstrap()`）。之后不经命令产生的新动作由产生它的故事追加
 * （ADMIN-US-248 的设置配额、部署方把已有账号加为成员）。
 */
export const systemAuditActions: readonly string[] = Object.freeze(['bootstrap', 'set_quota', 'add_member']);
/**
 * 写审计的全部动作（X26）：Admin 命令入口的命令（不含不写审计的两种）、走平台的命令、成员与邀请动作，以及不经命令产生的动作。审计文案
 * 登记表的完备性以它为全集，不随命令入口收下哪几种命令而变。
 */
export const auditedActions: readonly string[] = Object.freeze([
  ...adminCommandTypes.filter(type => !unauditedCommands.includes(type)),
  ...teamCommandTypes,
  ...memberActions,
  ...systemAuditActions
]);

/** 回执在哪一边：平台的上传回执、平台的 PR 回执，或 Admin 的回执表。 */
export type ReceiptHome = 'commits' | 'pulls' | 'admin';
/** 每种命令的回执在哪一边（X16）；没有回执的为 null。 */
const receiptHomes: Readonly<Record<Command['type'], ReceiptHome | null>> = {
  upload: 'commits',
  pr: 'pulls',
  submit: 'pulls',
  merge_branch: 'pulls',
  pr_state: 'pulls',
  candidate: 'pulls',
  review: 'pulls',
  dismiss: 'pulls',
  merge: 'pulls',
  approve_merge: 'pulls',
  auto_merge: 'pulls',
  policy: 'pulls',
  // 数据模式只由部署登记，会话里发不出这条命令
  schema: null,
  task: 'admin',
  fork: 'admin',
  succeed: 'admin',
  rename_task: 'admin',
  archive_task: 'admin',
  restore_task: 'admin',
  delete_task: 'admin',
  transfer_task: 'admin',
  answer_transfer: 'admin',
  cancel_transfer: 'admin',
  thread: 'admin',
  reply: 'admin',
  edit_comment: 'admin',
  resolve_thread: 'admin',
  subscribe: null,
  read_notice: null
};
/**
 * 按幂等键确认结果时到哪一边查回执（X16）。
 *
 * @param type - 命令类型
 * @returns 平台的上传回执（`commits`）、平台的 PR 回执（`pulls`）、Admin 的回执表（`admin`）；没有回执可查的为 null
 */
export const receiptHomeOf = (type: Command['type']): ReceiptHome | null => receiptHomes[type];

/** 一种平台命令认的 Admin 命令名。命令名里的 `review`、`merge` 与权限同名，写成参数，不与权限组合混淆（ADMIN-US-241 的源码扫描）。 */
const accepting = <const T extends readonly TeamCommandType[]>(...types: T): T => types;

/**
 * 每种平台命令认哪几种 `meta.admin.type`（X6）：Admin 的命令入口只收翻译出来的请求，不带或带错的都要拒绝。Admin 从不经 HTTP 发平台的
 * 改标题、转草稿、关闭、重开与改指来源，数据模式只由部署登记，这几种一种也不认。平台命令的名字同平台的事件与回执（`TeamCommandEvent`）。
 */
export const platformMetaTypes = Object.freeze({
  create: accepting('pr'),
  submit: accepting('submit'),
  merge_branch: accepting('merge_branch'),
  transition: accepting('submit', 'pr_state'),
  candidate: accepting('candidate'),
  review: accepting('review', 'dismiss'),
  merge: accepting('merge'),
  approve_merge: accepting('approve_merge'),
  auto_merge: accepting('auto_merge'),
  policy: accepting('policy'),
  schema: accepting(),
  edit: accepting(),
  draft: accepting(),
  close: accepting(),
  reopen: accepting(),
  retarget: accepting()
} satisfies Readonly<Record<string, readonly TeamCommandType[]>>);
