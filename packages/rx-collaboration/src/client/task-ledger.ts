import {
  demand,
  receiptRetentionMs,
  type Command,
  type Commit,
  type SchemaManifest,
  type Stage,
  type Task
} from '../model.js';
import { parseSchemaManifest } from '../schema.js';
import type { TeamCommandRequest } from '../team-commands/request.js';
import type { CarryProblem } from './carry.js';
import { retiredCommands, untranslatedRecord, type PendingRequest } from './pending-requests.js';

/** 一个本机任务的身份：用户 × 团队 × 应用 × 任务。进账本键、团队库名与解锁集合，不只存在于框架内存里（ADMIN-US-204）。 */
export interface Context {
  userId: string;
  teamId: string;
  appId: string;
  taskId: string;
}
/** 上下文的比较键：四项按固定顺序组成的 JSON 数组。 */
export const contextKey = (context: Context) =>
  JSON.stringify([context.userId, context.teamId, context.appId, context.taskId]);

/**
 * 一次尚未确认的上传：幂等键、发出时的远端任务头、这次上传的最后一个提交与形成时间。
 * 提交本身在团队库的提交图里（不可变），任务分支是线性的，`expectedHead` 之后到 `head` 为止的提交由提交图唯一确定，
 * 重试时原样交出同一批提交与同一个幂等键。`createdAt` 只用于判断是否还能自动重试，不随请求发出。
 */
export interface PendingUpload {
  operationId: string;
  expectedHead: string;
  head: string;
  createdAt: number;
  /**
   * 未登记分支第一次推送的登记信息（名称与起点，ADMIN-US-229）；重试原样带上，已登记时为 null。`originBase` 是仅在此设备时更新过的
   * 分支声明的原起点（第一次更新之前的起点，ADMIN-US-256），没更新过时为 null；升级前写下的记录没有这个字段，服务端按 null 收下。
   */
  register: { name: string; base: string; originBase: string | null } | null;
}

/** 分支名称的来源（ADMIN-US-249）：未命名（界面显示「主干」）、系统起名（保存即得名）、用户起名；决定修改清零后的去留。 */
export type NameSource = 'unnamed' | 'system' | 'user';

/**
 * 本机分支记录里的一条：同步与解锁需要的元数据。记录、工作树与提交都在团队库里（平台 working-tree），这里没有任何记录取值。
 * - `context.taskId` 是分支的云端标识：本机建工作分支时生成，第一次推送才登记（`registered`，ADMIN-US-229）；
 * - `base` 是建分支时的本机主干头（已登记的分支是云端记下的起点），`branchId` 是团队库里承载这条分支的平台分支；
 * - `remoteHead` 是服务端最近一次确认的分支头，团队库里一定有这个提交；没登记时等于 `base`；
 * - `name` 未命名时为空串，`nameSource` 写明来源；`createdAt` 是本机建这条分支（含取回）的时间；
 * - `unpushed` 是最近一次重算或离开这条分支时记下的未推送条数（推送待确认时 `unpushedSaved` 是其中不在这次上传里的条数），`behind` 是起点
 *   之后已经落到本机主干的版本数（ADMIN-US-230 累加）；
 * - `uploads` 至多一条，是正在确认中的上传；`forkArchive` 记下另存为新分支时带走的本机头，原分支之后可以跟随远端；
 * - `carrying` 是把这条已推送分支上的修改带到新分支的进行中标记（{@link CarryMarker}），放弃完成后清除；
 * - `locked` 与 `verifiedAt` 决定离线冷启动能不能解锁它：退出账号即锁定，只有联网验证过、未锁定的分支可以离线打开。
 */
export interface TaskEntry {
  context: Context;
  name: string;
  nameSource: NameSource;
  base: string;
  branchId: string;
  remoteHead: string;
  registered: boolean;
  createdAt: number;
  unpushed: number;
  /** 最早一项未推送修改的保存时间（ADMIN-US-234 长期未推送提醒）：↑N 从 0 变为正数时记下、归零时清除；没有未推送修改时没有 */
  unpushedSince?: number;
  /**
   * 推送待确认期间不在这次上传里的记录数（ADMIN-US-272 AC#4）：工作树里的，加上排在这一批后面、还没上传的版本里的。这条分支不开着时回执
   * 查到已被接受，`unpushed` 就只剩它；只在有待确认的上传时记下，上传清空时清除
   */
  unpushedSaved?: number;
  behind: number;
  uploads: PendingUpload[];
  forkArchive?: { taskId: string; head: string };
  carrying?: CarryMarker;
  /**
   * 已合并的遮罩已确认（ADMIN-US-235 AC#2、AC#10）：这台设备不再为这条分支起 `merged` 遮罩——点过「继续编辑」或「拉取」，或这次合并
   * 就是本人在这台设备上发起的。
   */
  mergedSeen?: boolean;
  /** 已合并分支上未推送修改的去向（ADMIN-US-235 步骤三）；还没处理时没有 */
  mergedMove?: MergedMove;
  /**
   * 原起点（ADMIN-US-256）：第一次更新分支之前的起点，之后的更新不改它；从没更新过时没有。仅在此设备的分支第一次推送时随登记声明
   * （{@link PendingUpload.register}），已登记分支的原起点由服务端在接替时带过去。
   */
  originBase?: string;
  /** 接替自（ADMIN-US-256）：这条分支是更新已推送的分支得到的接替分支时，记下被接替的那条（离线也能打开「更新前的历史」） */
  succeededFrom?: string;
  /** 接替登记进行中的标记（{@link SuccessionMarker}）：发出接替登记之前记在被接替分支的条目上，结算或明确被拒后清除 */
  succession?: SuccessionMarker;
  /** 更新分支写入进行中的标记（{@link UpdateMarker}）：往新平台分支写入之前记下，改指或撤回之后清除 */
  updating?: UpdateMarker;
  /**
   * 本机归档时间（毫秒，ADMIN-US-253）：只对仅在此设备的分支，分支页上归档时记下、恢复时清除；已登记分支的归档在云端的状态行里
   */
  archivedAt?: number;
  /**
   * 本机已删除、不再列出（ADMIN-US-253 AC#5）：早先的版本在平台分支删不得时这样标记，现在删除时直接删掉记录，只为认得已存下的记录留着
   */
  deleted?: true;
  /**
   * 当前分支在另一台设备被归档之后，这台设备的 `archived` 遮罩已起过（ADMIN-US-253 AC#15）：每台设备每条分支一次，恢复之后清除
   */
  archivedSeen?: true;
  locked: boolean;
  verifiedAt: number;
}
/**
 * 一条分支上不再有未推送的修改（都带走、放弃或跟上了云端）：条数归零，连同最早保存时间与不在待确认上传里的条数一起清掉。只清条数、留着日期，
 * 下一次保存就会被说成早已没推送（ADMIN-US-234）。
 */
export const nothingUnpushed = { unpushed: 0, unpushedSince: undefined, unpushedSaved: undefined } as const;

/**
 * 更新分支写入进行中的标记（ADMIN-US-256）：开始往新平台分支重放之前记在分支的条目上，条目改指新分支（或撤回）时在同一次写入里清除。
 * 中途被打断（标签页被关、崩溃）时条目仍指原平台分支，下次进入删掉这条新分支、清掉标记：原分支在成功之前没有被写入，修改都还在它上面。
 */
export interface UpdateMarker {
  /** 重放写入的新平台分支 */
  readonly branchId: string;
}

/**
 * 接替登记进行中的标记（ADMIN-US-256 步骤二）：已推送分支的更新在新平台分支上存成版本之后、发出接替登记之前，记在被接替分支的条目上。
 * 结果不确定时它和新平台分支、那个版本一起保留（待确认记录只存幂等键与版本范围，重试时从这条平台分支重新导出），被接受时据它写接替分支的
 * 条目（{@link successorEntry}），明确被拒时删掉新平台分支并清除。
 */
export interface SuccessionMarker {
  /** 接替登记的幂等键 */
  readonly operationId: string;
  /** 接替分支的云端标识（本机生成，重试沿用） */
  readonly taskId: string;
  /** 承载接替分支的新平台分支 */
  readonly branchId: string;
  /** 新起点：更新时的本机主干头 */
  readonly base: string;
  /** 接替分支的头：重放存成的版本；重放为空时等于新起点 */
  readonly head: string;
  /**
   * 第一次发出时被接替分支的预期头（接替登记的 `expectedHead`）：进入时补写待确认记录（{@link TaskEntry.succession} 留着、记录没写下）
   * 沿用它，不取条目此刻的云端头
   */
  readonly expectedHead: string;
  /** 形成时间（毫秒）：自动重试期限从它算起 */
  readonly createdAt: number;
  /**
   * 记下标记时被接替分支的头与工作树修订号：「确认结果」查到接替已被接受时据它判断原分支此后有没有新的修改——没有才删掉原分支的条目，
   * 有就留着它，不丢修改
   */
  readonly origin: { readonly head: string; readonly workingTree: number };
}

/**
 * 仅在此设备的分支更新之后的条目（ADMIN-US-256 步骤二）：同一个键（云端标识不变，名称、名称来源与未登记状态不变），改指新平台分支，
 * 起点与云端头都是新起点；原起点只在第一次更新时记下（之前的起点），之后的更新不改；不再落后，没有待上传的记录（原来的版本已重放进
 * 新分支上的修改），进行中标记一并清除。
 *
 * @param current - 更新前的条目
 * @param change - 新平台分支、新起点与新分支上的未推送记录数
 * @returns 新条目
 */
export function updatedEntry(
  current: TaskEntry,
  change: { readonly branchId: string; readonly base: string; readonly unpushed: number }
): TaskEntry {
  return {
    ...current,
    branchId: change.branchId,
    base: change.base,
    remoteHead: change.base,
    originBase: current.originBase ?? current.base,
    behind: 0,
    unpushed: change.unpushed,
    unpushedSince: change.unpushed ? current.unpushedSince : undefined,
    unpushedSaved: undefined,
    uploads: [],
    forkArchive: undefined,
    updating: undefined
  };
}

/**
 * 接替登记被接受之后接替分支的条目（ADMIN-US-256 步骤二）：按被接替分支条目上的接替标记，键换成接替分支的云端标识，名称继承、用户起名、
 * 已登记，起点是新起点、云端头是回执里的头，记下接替自与原起点（被接替分支的原起点，没有则取它的起点，与服务端同一口径）。更新拆成了几个版本时
 * 只有第一批随接替登记发出，其余的计入 `unpushed`。
 * 被接替分支的条目由调用方随后删掉。
 *
 * @param original - 被接替分支的条目（带接替标记）
 * @param change - 回执里接替分支的头、这个头之后还没推送的项数与此刻的时间
 * @returns 接替分支的条目
 */
export function successorEntry(
  original: TaskEntry,
  change: { readonly head: string; readonly unpushed: number; readonly now: number }
): TaskEntry {
  const marker = original.succession;
  demand(marker, 'stale', '没有进行中的更新分支');
  return {
    context: { ...original.context, taskId: marker.taskId },
    name: original.name,
    nameSource: 'user',
    base: marker.base,
    branchId: marker.branchId,
    remoteHead: change.head,
    registered: true,
    createdAt: original.createdAt,
    unpushed: change.unpushed,
    ...(change.unpushed && { unpushedSince: original.unpushedSince ?? change.now }),
    behind: 0,
    uploads: [],
    originBase: original.originBase ?? original.base,
    succeededFrom: original.context.taskId,
    locked: false,
    verifiedAt: change.now
  };
}

/**
 * 跟到或搬到接替分支之后接替分支的条目（ADMIN-US-256 AC#4，另一台设备）：键换成接替分支的云端标识，名称、起点、接替自与原起点取团队页里的
 * 接替分支（此设备没有发起这次接替，不按接替标记），用户起名、已登记，指向新导入的平台分支，云端头是导入到的那个；搬过去时工作树里是此设备的
 * 修改（`unpushed` 项，最早一项的保存时间沿用原分支的，没记过时取此刻），跟过去时为 0。落后数是接替分支的起点到本机主干头之间的主干版本数。原分支的条目由
 * 调用方随后删掉。
 *
 * @param original - 被接替的原分支在此设备上的条目
 * @param successor - 团队页里的接替分支
 * @param change - 新平台分支、云端头、落后数、未推送项数与此刻的时间
 * @returns 接替分支的条目
 */
export function followedEntry(
  original: TaskEntry,
  successor: Pick<Task, 'id' | 'name' | 'base' | 'succeededFrom' | 'originBase'>,
  change: {
    readonly branchId: string;
    readonly head: string;
    readonly behind: number;
    readonly unpushed: number;
    readonly now: number;
  }
): TaskEntry {
  return {
    context: { ...original.context, taskId: successor.id },
    name: successor.name,
    nameSource: 'user',
    base: successor.base,
    branchId: change.branchId,
    remoteHead: change.head,
    registered: true,
    createdAt: original.createdAt,
    unpushed: change.unpushed,
    ...(change.unpushed && { unpushedSince: original.unpushedSince ?? change.now }),
    behind: change.behind,
    uploads: [],
    ...(successor.originBase !== null && { originBase: successor.originBase }),
    ...(successor.succeededFrom !== null && { succeededFrom: successor.succeededFrom }),
    locked: false,
    verifiedAt: change.now
  };
}

/**
 * 已合并分支上未推送修改的去向（ADMIN-US-235 AC#3、AC#4）：搬到了哪条分支（几项，关闭条目之后记 `dismissed`）、与主干新版本不一致
 * 没有搬（不一致的那几项），或已放弃。需要处理里的 `merged` 条目据它写明。
 */
export type MergedMove =
  | { state: 'moved'; taskId: string; name: string; count: number; dismissed?: boolean }
  | { state: 'blocked'; problems: CarryProblem[] }
  | { state: 'discarded' };

/**
 * 「带到新分支」的进行中标记（ADMIN-US-273）：开始往新分支写入之前记在原分支的条目上，原分支放弃这些修改之后清除。
 * 先复制后放弃，中途被打断时下次进入工作台按它续做：新分支上的条目数等于 `count` 就补做放弃，否则删掉新分支与它的条目。
 */
export interface CarryMarker {
  /** 新分支的云端标识（本机记录的键）。 */
  taskId: string;
  /** 新分支的平台分支 ID。 */
  branchId: string;
  /** 写到新分支的修改条数：写完之后新分支工作树里应有的条目数。 */
  count: number;
  /**
   * 从别的位置发起时，发起时所在的平台分支（逐项选择后搬到新分支，ADMIN-US-256 AC#7）：续做之后回到这里，不停到新分支或已合并的分支上。
   * 从原分支发起的（ADMIN-US-273 的带走、停在已合并分支上发起的逐项选择后搬）没有。
   */
  origin?: string;
}

/**
 * 恢复进行中的标记（ADMIN-US-258 AC#10）：恢复前所在的平台分支与恢复要建的新平台分支。新分支登记进本机记录之前一直在；中途被打断时
 * 下次进入回到原分支、删掉新分支（不存在则跳过）。
 */
export interface RestoreMarker {
  /** 恢复前所在的平台分支 */
  origin: string;
  /** 恢复新建的平台分支 */
  branchId: string;
}

/** 账本用的键值存储（浏览器里是 `localStorage`，单测里是内存实现）：按键读写、删除与按序号枚举键。 */
export interface LedgerStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * 本机自动重试待确认请求的期限：比服务端回执保留期（{@link receiptRetentionMs}）早一天停止，
 * 给本机与服务端的时钟偏差留出余量；超过后服务端可能已清理回执，无法再用原幂等键确认结果，交给用户确认。
 */
export const autoRetryWindowMs = receiptRetentionMs - 86_400_000;
/** 首次发出（或形成）于 `createdAt` 的请求是否已超过自动重试期限；没有有效时间的按已超过处理。 */
export function retryWindowPassed(createdAt: number | undefined, now = Date.now()): boolean {
  return createdAt === undefined || !Number.isFinite(createdAt) || now - createdAt >= autoRetryWindowMs;
}
/**
 * 待确认的上传还原成上传命令：只取命令字段，本机记账用的 `createdAt` 与 `head` 不随请求发出；登记信息原样带上（按整条命令的指纹比对回执）。
 *
 * 发出去的是 `CommandRoute.prepare()` 由它翻出的平台请求（ADMIN-US-290 阶段 E2）。请求体里有版本内容，不进待确认记录；同一条记录与同一批
 * 版本每次翻出来逐字节相同，重试时再翻一遍就是原来那个请求。
 */
export function uploadCommand(
  taskId: string,
  upload: PendingUpload,
  commits: Commit[]
): Extract<Command, { type: 'upload' }> {
  return {
    type: 'upload',
    register: upload.register,
    taskId,
    operationId: upload.operationId,
    expectedHead: upload.expectedHead,
    commits
  };
}

/**
 * 本机分支记录（ADMIN-US-249）：每条分支一个存储键（格式版本、用户、空间与分支的云端标识），读改写只碰这一条，
 * 列出时按键前缀枚举、按建分支时间排序。两个标签页交错改写不同分支不会盖掉对方；同一条分支的并发写以后写者为准，
 * 每一项都能从团队库与服务端重新得到（远端头可重读，上传按幂等键与提交 ID 去重），不会因此丢失已保存的编辑。
 */
export class TaskLedger {
  /** @param storage - 本机记录所在的存储；重新载入本机副本（ADMIN-US-236）按工作台清理本机存储时用同一份 */
  constructor(readonly storage: LedgerStorage) {}
  /** 某个用户的全部条目，按建分支时间（相同时按键）。存储里损坏的条目（不是 JSON 对象、形状不全）按没有处理，下一次写入即覆盖坏值。 */
  list(userId: string): TaskEntry[] {
    const prefix = userPrefix(userId);
    const keys: string[] = [];
    for (let index = 0; index < this.storage.length; index++) {
      const key = this.storage.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    return keys
      .sort()
      .flatMap(key => parseEntry(this.storage.getItem(key)) ?? [])
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  /** 读一条分支的条目（副本）；没有时为 undefined。 */
  read(context: Context): TaskEntry | undefined {
    return parseEntry(this.storage.getItem(entryKey(context)));
  }
  /**
   * 改写一条分支的条目：`change` 收到当前条目（没有时为 undefined）并交回新条目，新条目的上下文必须与 `context` 一致。
   * @returns 写入后的条目（副本）。
   */
  write(context: Context, change: (current: TaskEntry | undefined) => TaskEntry): TaskEntry {
    const next = change(this.read(context));
    demand(contextKey(next.context) === contextKey(context), 'invalid', '本地上下文不匹配');
    this.storage.setItem(entryKey(context), JSON.stringify(next));
    return structuredClone(next);
  }
  /** 删除一条分支的条目（未命名分支建到一半被打断、修改清零后不再保留的条目）。 */
  remove(context: Context): void {
    this.storage.removeItem(entryKey(context));
  }
  /**
   * 这个空间在此设备上的首次载入是否已完成（ADMIN-US-237）：最后一页主干导入成功之后才记下。空间级记录用单独的键，
   * 不与分支条目共用。
   */
  spaceLoaded(scope: SpaceScope): boolean {
    return this.storage.getItem(spaceKey(scope)) === 'loaded';
  }
  /** 记下这个空间的首次载入已完成；首次载入进行中的标记（{@link loadOrigin}）随之清除。 */
  markSpaceLoaded(scope: SpaceScope): void {
    this.storage.setItem(spaceKey(scope), 'loaded');
    this.storage.removeItem(loadOriginKey(scope));
  }
  /**
   * 首次载入进行中的标记（ADMIN-US-239）：载入切到主干镜像之前记下载入前激活的平台分支，载入结束切回它之后
   * 清除，载入完成时一并清除。载入途中被打断（标签页被关、崩溃）时库停在主干镜像上，下次进入的载入据它切回那条分支，而不是落到「主干」
   * 位置、让那条分支上的修改找不到。
   * @returns 载入前所在的平台分支；没有进行中的载入时为 null
   */
  loadOrigin(scope: SpaceScope): string | null {
    return this.storage.getItem(loadOriginKey(scope));
  }
  /** 记下（`branchId` 为平台分支）或清除（`null`）首次载入进行中的标记。 */
  setLoadOrigin(scope: SpaceScope, branchId: string | null): void {
    if (branchId === null) this.storage.removeItem(loadOriginKey(scope));
    else this.storage.setItem(loadOriginKey(scope), branchId);
  }
  /**
   * 首次载入进行到哪里（ADMIN-US-239）：已载入的版本数与总数（总数未知时为 null），与「已载入完成」同一个键。续传从本机主干头接着下载
   * （恰好只载入了一个版本时，主干头是云端主干的根，靠它与本机自己写下的根分辨），它供进度页从已载入的数量接着显示，以及同一账号的
   * 其他标签页显示同一进度。
   * @returns 进度；没开始、已完成或读不懂时为 null
   */
  spaceLoadProgress(scope: SpaceScope): SpaceLoadProgress | null {
    const raw = this.storage.getItem(spaceKey(scope));
    if (!raw || raw === 'loaded') return null;
    try {
      const value = JSON.parse(raw) as Partial<Record<keyof SpaceLoadProgress, unknown>> | null;
      if (typeof value?.loaded !== 'number') return null;
      return { loaded: value.loaded, total: typeof value.total === 'number' ? value.total : null };
    } catch {
      return null;
    }
  }
  /** 记下首次载入的进度（每导入一页记一次）。 */
  setSpaceLoadProgress(scope: SpaceScope, progress: SpaceLoadProgress): void {
    this.storage.setItem(spaceKey(scope), JSON.stringify(progress));
  }
  /** 此设备这个空间的本机主干头（ADMIN-US-230）：首次载入与每次拉取落地之后记下；没记过时为 null。 */
  mainHead(scope: SpaceScope): string | null {
    return this.storage.getItem(mainHeadKey(scope));
  }
  /** 记下这个空间的本机主干头。 */
  setMainHead(scope: SpaceScope, head: string): void {
    this.storage.setItem(mainHeadKey(scope), head);
  }
  /**
   * 落盘的数据模式清单（ADMIN-US-239）：随本机副本按版本存，版本不可变；离线时导入预览与「我的修改」的字段标签读它。没存过或读不懂时
   * 为 null。
   */
  schemaManifest(scope: SpaceScope, version: number): SchemaManifest | null {
    const raw = this.storage.getItem(schemaKey(scope, version));
    if (raw === null) return null;
    try {
      return parseSchemaManifest(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  /** 把一个版本的数据模式清单存进本机。 */
  setSchemaManifest(scope: SpaceScope, version: number, manifest: SchemaManifest): void {
    this.storage.setItem(schemaKey(scope, version), JSON.stringify(manifest));
  }
  /** 上次在线读到的当前数据模式版本（离线时据它找落盘的清单）；没记过或读不懂时为 null。 */
  schemaVersion(scope: SpaceScope): number | null {
    const value = Number(this.storage.getItem(schemaVersionKey(scope)));
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  /** 记下当前数据模式版本。 */
  setSchemaVersion(scope: SpaceScope, version: number): void {
    this.storage.setItem(schemaVersionKey(scope), String(version));
  }
  /**
   * 以可写方式打开过这份工作台副本的应用里最高的内置编号（ADMIN-US-292 AC#8）；没记过或读不懂时为 null。比它旧的应用不认识表里的新字段，
   * 不能再改这份副本。
   */
  copySchemaVersion(scope: SpaceScope): number | null {
    const value = Number(this.storage.getItem(copySchemaKey(scope)));
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  /** 记下以可写方式打开副本的应用的内置编号：只升不降。 */
  setCopySchemaVersion(scope: SpaceScope, version: number): void {
    if (version > (this.copySchemaVersion(scope) ?? 0)) this.storage.setItem(copySchemaKey(scope), String(version));
  }
  /**
   * 拉取进行中的标记（ADMIN-US-250 AC#4、AC#6）：要停到主干镜像上之前记下发起时所在的平台分支，回到原位置之后清除。拉取落地不切到
   * 镜像（US-332），只有发现镜像上有误写时停过去（交给 mirror-dirty 遮罩，搬完回到这条分支）；更新分支的第一段读主干一侧时也停在镜像上。
   * 期间被打断（标签页被关）时库停在主干镜像上，下次进入据它回到之前的那条分支，而不是「主干」位置。
   * @returns 拉取前所在的平台分支；没有进行中的拉取时为 null
   */
  pullOrigin(scope: SpaceScope): string | null {
    return this.storage.getItem(pullOriginKey(scope));
  }
  /** 记下（`branchId` 为平台分支）或清除（`null`）拉取进行中的标记。 */
  setPullOrigin(scope: SpaceScope, branchId: string | null): void {
    if (branchId === null) this.storage.removeItem(pullOriginKey(scope));
    else this.storage.setItem(pullOriginKey(scope), branchId);
  }
  /**
   * 恢复进行中的标记（ADMIN-US-258 AC#10）：恢复切到主干镜像之前记下原分支与将要建的新分支（平台分支），新分支登记进本机记录（或恢复
   * 失败回到原分支）之后清除。恢复中途被打断（标签页被关）时，下次进入据它回到原分支、删掉没完成的新分支，不留下半成品。
   * @returns 进行中的恢复；没有或存储里的值读不懂时为 null
   */
  restoring(scope: SpaceScope): RestoreMarker | null {
    const raw = this.storage.getItem(restoringKey(scope));
    if (raw === null) return null;
    try {
      const value: unknown = JSON.parse(raw);
      const { origin, branchId } = (value ?? {}) as Partial<Record<keyof RestoreMarker, unknown>>;
      return typeof origin === 'string' && typeof branchId === 'string' ? { origin, branchId } : null;
    } catch {
      return null;
    }
  }
  /** 记下（`marker`）或清除（`null`）恢复进行中的标记。 */
  setRestoring(scope: SpaceScope, marker: RestoreMarker | null): void {
    if (marker === null) this.storage.removeItem(restoringKey(scope));
    else this.storage.setItem(restoringKey(scope), JSON.stringify(marker));
  }
  /**
   * 此设备上这个身份进入过的工作台（契约 C12「一个工作台」）：在线进入时记下，离线进入与「无权访问」的判定读它。
   * 没有进入过、或存储里的值损坏时为 null。
   */
  workbench(userId: string): WorkbenchRecord | null {
    const raw = this.storage.getItem(workbenchKey(userId));
    if (raw === null) return null;
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object') return null;
      const { teamId, appId, name } = value as Partial<WorkbenchRecord>;
      return typeof teamId === 'string' && typeof appId === 'string' && typeof name === 'string' ?
          { teamId, appId, name }
        : null;
    } catch {
      return null;
    }
  }
  /** 记下这个身份进入的工作台；同时清掉主动退出的标记（{@link markLeft}）：重新加入之后再被移出，说明页按被移出写。 */
  rememberWorkbench(userId: string, workbench: WorkbenchRecord): void {
    const { teamId, appId, name } = workbench;
    this.storage.setItem(workbenchKey(userId), JSON.stringify({ teamId, appId, name }));
    this.storage.removeItem(leftKey(userId));
  }
  /**
   * 记下这个身份主动退出了工作台（ADMIN-US-272）：发出退出命令之前记下，退出没有成功时由 {@link forgetLeft} 清掉。同一浏览器里
   * 开着工作台的其他标签页收到撤权事件时读它，无权访问页写明「你已退出工作台」而不是被移出；刷新之后同样。
   */
  markLeft(userId: string): void {
    this.storage.setItem(leftKey(userId), '1');
  }
  /** 退出没有成功（被拒绝或仍是成员）：清掉主动退出的标记。 */
  forgetLeft(userId: string): void {
    this.storage.removeItem(leftKey(userId));
  }
  /** 这个身份是不是主动退出了工作台（无权访问页的说法据此区分退出与被移出）。 */
  leftWorkbench(userId: string): boolean {
    return this.storage.getItem(leftKey(userId)) !== null;
  }
  /**
   * 此设备上次在线读到的主干保护（ADMIN-US-243）：每次读到工作区行时记下修订号、阶段配置与读取时间，离线时「主干保护」页
   * 只读显示它。没有记过、或存储里的值损坏时为 null。
   */
  protection(scope: SpaceScope): CachedProtection | null {
    const raw = this.storage.getItem(protectionKey(scope));
    if (raw === null) return null;
    try {
      const value: unknown = JSON.parse(raw);
      return cachedProtection(value) ? value : null;
    } catch {
      return null;
    }
  }
  /** 记下这个空间在线读到的主干保护。 */
  rememberProtection(scope: SpaceScope, value: CachedProtection): void {
    this.storage.setItem(protectionKey(scope), JSON.stringify(value));
  }
  /**
   * 上次在线读到的我名下的云端分支（ADMIN-US-252 AC#2）：每次在线读到团队页时记下云端标识、名称与状态（新的在前）。离线时芯片下拉
   * 照此列出：此设备有的照常切换、状态词沿用这里的值，没有取回的停用并写明需要联网。没有记过、或存储里的值损坏时为空。
   */
  remoteBranches(scope: SpaceScope): RemoteBranch[] {
    const raw = this.storage.getItem(remoteBranchesKey(scope));
    if (raw === null) return [];
    try {
      const value: unknown = JSON.parse(raw);
      return Array.isArray(value) && value.every(isRemoteBranch) ? value : [];
    } catch {
      return [];
    }
  }
  /** 记下这个工作台在线读到的我名下的云端分支。 */
  rememberRemoteBranches(scope: SpaceScope, branches: readonly RemoteBranch[]): void {
    const kept = branches.map(({ id, name, state }) => ({ id, name, state }));
    this.storage.setItem(remoteBranchesKey(scope), JSON.stringify(kept));
  }
  /**
   * 锁定一个用户的全部条目（退出账号、被移出、退出工作台）：条目与团队库都保留，离线冷启动不再解锁它们，直到联网重新验证。锁定戳
   * （{@link lockStamp}）先加一：同一浏览器里别的标签页在这之前发出、之后才读到的团队页据此不解锁。
   */
  lock(userId: string): void {
    this.storage.setItem(lockStampKey(userId), String(this.lockStamp(userId) + 1));
    for (const entry of this.list(userId)) this.write(entry.context, current => ({ ...current!, locked: true }));
  }
  /**
   * 这个用户在此设备上的锁定戳：每次 {@link lock} 加一，同一份存储上的各个标签页共用，从不清除。联网读取团队页之前记下它，读到之后
   * 交给 {@link unlock}：期间锁过（另一个标签页退出工作台、被告知已被移出、退出账号）时那份读取不算确认。没锁过、或存储里的值不是
   * 非负整数时为 0。
   */
  lockStamp(userId: string): number {
    const value = Number(this.storage.getItem(lockStampKey(userId)));
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  }
  /**
   * 解锁一个用户在一个工作台的全部条目（契约 C01「在线刷新会话或重新认证、确认同一用户仍有权限后解锁」）：联网读到这个工作台之后调用，
   * 退出、会话失效或被移出时锁上的分支一起解锁，不只是落脚的那一条。只清锁定，验证时间不动（从没联网验证过的离线照旧打不开）；
   * 别的工作台、别的账号不动。读取发出之后又锁过（锁定戳与 `stamp` 不同）时什么也不做：那份读取早于这次锁定，不能把它撤回。
   *
   * @param scope - 用户 × 团队 × 应用
   * @param stamp - 读取发出之前的锁定戳（{@link lockStamp}）
   */
  unlock(scope: SpaceScope, stamp: number): void {
    if (this.lockStamp(scope.userId) !== stamp) return;
    const locked = this.list(scope.userId).filter(
      entry => entry.locked && entry.context.teamId === scope.teamId && entry.context.appId === scope.appId
    );
    for (const entry of locked) this.write(entry.context, current => ({ ...current!, locked: false }));
  }
  /**
   * 联网确认之后写下一条分支（契约 C01「在线刷新会话或重新认证、确认同一用户仍有权限后解锁」）：停到、打开或重建一条分支时经这里解除它的
   * 锁定、记下验证时间。锁定戳仍是确认用的那次读取发出之前的（`stamp`）才算确认；期间锁过（另一个标签页退出工作台、被告知已被移出、
   * 退出账号）时那份确认早于这次锁定，条目写成锁定的、验证时间不动——锁定之后才写下的条目没被那次锁定覆盖到，同样锁上（修订第 ⑥ 项）。
   *
   * @param entry - 要写下的条目（本机记录里的，或刚建好的分支）
   * @param stamp - 确认用的读取发出之前的锁定戳（{@link lockStamp}）
   * @returns 写下的条目
   */
  confirm(entry: TaskEntry, stamp: number): TaskEntry {
    const confirmed = this.lockStamp(entry.context.userId) === stamp;
    return this.write(entry.context, current =>
      confirmed ?
        { ...entry, locked: false, verifiedAt: Date.now() }
      : { ...entry, locked: true, verifiedAt: current?.verifiedAt ?? entry.verifiedAt }
    );
  }
  /**
   * 这个工作台的待确认请求（ADMIN-US-232），按首次发出时间排列；每条单独成键（按幂等键），多个标签页交错写不互相覆盖。
   * 存储里损坏的记录按没有处理并清掉；不再有的命令类型（{@link retiredCommands}，ADMIN-US-290 阶段 M）与没有平台请求的
   * （{@link untranslatedRecord}，阶段 E2）不列出，由 {@link TaskLedger.dropRetiredPending} 与 {@link TaskLedger.dropUntranslatedPending} 清掉。
   */
  pendingRequests(scope: SpaceScope): PendingRequest[] {
    const requests: PendingRequest[] = [];
    for (const key of pendingKeys(this.storage, scope)) {
      const request = parsePending(this.storage.getItem(key));
      if (!request) this.storage.removeItem(key);
      else if (!retiredCommands.includes(request.type) && !untranslatedRecord(request)) requests.push(request);
    }
    return requests.sort((a, b) => a.createdAt - b.createdAt || a.operationId.localeCompare(b.operationId));
  }
  /**
   * 清掉这个工作台里不再有的命令类型留下的待确认记录（{@link retiredCommands}，ADMIN-US-290 阶段 M 之前的成员调整与撤回邀请）。
   *
   * @param scope - 用户 × 工作台
   * @returns 清掉的条数（调用方据此提示一次）
   */
  dropRetiredPending(scope: SpaceScope): number {
    return dropPending(this.storage, scope, request => retiredCommands.includes(request.type));
  }
  /**
   * 清掉这个工作台里阶段 C 的客户端写下的、走平台的命令的待确认记录（{@link untranslatedRecord}，ADMIN-US-290 阶段 E2）。
   *
   * @param scope - 用户 × 工作台
   * @returns 清掉的条数（调用方据此提示一次）
   */
  dropUntranslatedPending(scope: SpaceScope): number {
    return dropPending(this.storage, scope, untranslatedRecord);
  }
  /** 读一条待确认请求；没有或损坏时为 undefined。 */
  pendingRequest(scope: SpaceScope, operationId: string): PendingRequest | undefined {
    return parsePending(this.storage.getItem(pendingPrefix(scope) + operationId));
  }
  /** 记下（或改写）一条待确认请求。 */
  writePending(scope: SpaceScope, request: PendingRequest): void {
    this.storage.setItem(pendingPrefix(scope) + request.operationId, JSON.stringify(request));
  }
  /** 清掉一条待确认请求；没有时什么也不做。 */
  removePending(scope: SpaceScope, operationId: string): void {
    this.storage.removeItem(pendingPrefix(scope) + operationId);
  }
  /** 此设备上次打开这个工作台的时间（ADMIN-US-234 AC#5，「此设备上的数据」读它）；没记过时为 null。 */
  opened(scope: SpaceScope): number | null {
    const value = Number(this.storage.getItem(openedKey(scope)));
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  /** 记下这个工作台在此设备上被打开的时间。 */
  markOpened(scope: SpaceScope, at: number): void {
    this.storage.setItem(openedKey(scope), String(at));
  }
  /**
   * 按工作台删除本机记录（ADMIN-US-234 移除工作台副本）：这个 用户 × 工作台 的分支条目、落盘的数据模式清单与全部工作台级键（首次载入标记、
   * 首次载入进行中标记、主干头、拉取进行中标记、主干保护、待确认请求、上次打开时间），以及这个身份指向它的进入记录。别的账号、别的工作台不动。
   */
  removeWorkbench(scope: SpaceScope): void {
    const tag = JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    const prefixes = [
      `${entryPrefix}${tag.slice(0, -1)},`,
      pendingPrefix(scope),
      `${schemaPrefix}${tag.slice(0, -1)},`
    ];
    const exact = new Set([
      spaceKey(scope),
      loadOriginKey(scope),
      mainHeadKey(scope),
      schemaVersionKey(scope),
      copySchemaKey(scope),
      pullOriginKey(scope),
      restoringKey(scope),
      protectionKey(scope),
      openedKey(scope),
      remoteBranchesKey(scope)
    ]);
    const workbench = this.workbench(scope.userId);
    if (workbench?.teamId === scope.teamId && workbench.appId === scope.appId) exact.add(workbenchKey(scope.userId));
    const doomed: string[] = [];
    for (let index = 0; index < this.storage.length; index++) {
      const key = this.storage.key(index);
      if (key !== null && (exact.has(key) || prefixes.some(prefix => key.startsWith(prefix)))) doomed.push(key);
    }
    for (const key of doomed) this.storage.removeItem(key);
  }
}

/** 待确认请求的键前缀（格式版本加 用户 × 工作台）；其他标签页按它过滤 `storage` 事件。 */
export const pendingPrefix = (scope: SpaceScope) =>
  `admin-collaboration-pending-v2:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}:`;
/** 一个工作台的待确认记录的键（先收齐再读，读的途中清掉键不影响遍历）。 */
function pendingKeys(storage: LedgerStorage, scope: SpaceScope): string[] {
  const prefix = pendingPrefix(scope);
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  return keys;
}
/** 清掉一个工作台里符合条件的待确认记录，交回条数；损坏的留给 {@link TaskLedger.pendingRequests} 清。 */
function dropPending(storage: LedgerStorage, scope: SpaceScope, retired: (request: PendingRequest) => boolean): number {
  let dropped = 0;
  for (const key of pendingKeys(storage, scope)) {
    const request = parsePending(storage.getItem(key));
    if (!request || !retired(request)) continue;
    storage.removeItem(key);
    dropped++;
  }
  return dropped;
}
/** 存下的平台请求（ADMIN-US-290 阶段 E2）：形状完整，请求体里的幂等键就是这条记录的。 */
function isTeamRequest(value: unknown, operationId: string): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const { client, call, path, body } = value as Partial<Record<keyof TeamCommandRequest, unknown>>;
  return (
    (client === 'commits' || client === 'pulls') &&
    typeof call === 'string' &&
    typeof path === 'string' &&
    typeof body === 'object' &&
    body !== null &&
    Reflect.get(body, 'operationId') === operationId
  );
}
/** 存储里的一条待确认请求；形状不完整（存储里的值不可信）时为 undefined。 */
function parsePending(value: string | null): PendingRequest | undefined {
  if (value === null) return undefined;
  try {
    const record: unknown = JSON.parse(value);
    if (!record || typeof record !== 'object') return undefined;
    const { operationId, type, branchId, createdAt, code, missing, team } = record as Partial<
      Record<keyof PendingRequest, unknown>
    >;
    const valid =
      typeof operationId === 'string' &&
      typeof type === 'string' &&
      (branchId === null || typeof branchId === 'string') &&
      typeof createdAt === 'number' &&
      Number.isFinite(createdAt) &&
      typeof code === 'string' &&
      typeof missing === 'boolean' &&
      (team === undefined || isTeamRequest(team, operationId));
    return valid ? (record as PendingRequest) : undefined;
  } catch {
    return undefined;
  }
}

/** 一个字段的形状检查。 */
type FieldCheck = (value: unknown) => boolean;
const isText: FieldCheck = value => typeof value === 'string';
/** 有限数字：JSON 里 NaN 与无穷序列化成 null，读回来不是数字。 */
const isNumber: FieldCheck = value => typeof value === 'number' && Number.isFinite(value);
const isBoolean: FieldCheck = value => typeof value === 'boolean';
const isTrue: FieldCheck = value => value === true;
/** 可选字段：缺省（没有这个键）或形状合规；写成 `null` 或别的类型的不合规。 */
const optional =
  (check: FieldCheck): FieldCheck =>
  value =>
    value === undefined || check(value);
/** 是 JSON 对象（不是 `null`、不是数组）。 */
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
/** 对象的每个字段都通过检查表里它的检查；表里没有的字段不管（新版本多写的字段不拦）。 */
const matches = (value: unknown, checks: Readonly<Record<string, FieldCheck>>): boolean =>
  isObject(value) && Object.entries(checks).every(([key, check]) => check(value[key]));

/*
 * 下面的检查表对各自的接口穷尽（`satisfies Record<keyof …>`）：接口新增字段而不补检查，编译不过——条目写下的每个字段都有对应的检查，
 * 合法条目不会被当成坏值。
 */
const contextChecks = { userId: isText, teamId: isText, appId: isText, taskId: isText } satisfies Record<
  keyof Context,
  FieldCheck
>;
const uploadChecks = {
  operationId: isText,
  expectedHead: isText,
  head: isText,
  // 没有有效时间（缺失、NaN 序列化成 null）的上传按已过期处理（retryWindowPassed）、交给用户确认：不能因此丢掉条目与里面排队的上传
  createdAt: value => value === undefined || value === null || isNumber(value),
  // 登记信息里的原起点是后加的字段，升级前写下的记录没有
  register: value =>
    value === null ||
    matches(value, {
      name: isText,
      base: isText,
      originBase: (originBase: unknown) => originBase === undefined || originBase === null || isText(originBase)
    })
} satisfies Record<keyof PendingUpload, FieldCheck>;
const carryChecks = { taskId: isText, branchId: isText, count: isNumber, origin: optional(isText) } satisfies Record<
  keyof CarryMarker,
  FieldCheck
>;
const successionChecks = {
  operationId: isText,
  taskId: isText,
  branchId: isText,
  base: isText,
  head: isText,
  expectedHead: isText,
  createdAt: isNumber,
  origin: value => matches(value, { head: isText, workingTree: isNumber })
} satisfies Record<keyof SuccessionMarker, FieldCheck>;
const problemChecks = {
  kind: value => value === 'depends' || value === 'field' || value === 'record',
  entity: isText,
  recordId: isText,
  name: isText,
  label: optional(isText)
} satisfies Record<keyof CarryProblem, FieldCheck>;
/** 已合并分支上未推送修改的去向：三种状态各有自己的字段。 */
const isMergedMove: FieldCheck = value => {
  if (!isObject(value)) return false;
  switch (value['state']) {
    case 'moved':
      return matches(value, { taskId: isText, name: isText, count: isNumber, dismissed: optional(isBoolean) });
    case 'blocked':
      return Array.isArray(value['problems']) && value['problems'].every(problem => matches(problem, problemChecks));
    case 'discarded':
      return true;
    default:
      return false;
  }
};
const entryChecks = {
  context: value => matches(value, contextChecks),
  name: isText,
  nameSource: value => value === 'unnamed' || value === 'system' || value === 'user',
  base: isText,
  branchId: isText,
  remoteHead: isText,
  registered: isBoolean,
  createdAt: isNumber,
  unpushed: isNumber,
  unpushedSince: optional(isNumber),
  unpushedSaved: optional(isNumber),
  behind: isNumber,
  uploads: value => Array.isArray(value) && value.every(upload => matches(upload, uploadChecks)),
  forkArchive: optional(value => matches(value, { taskId: isText, head: isText })),
  carrying: optional(value => matches(value, carryChecks)),
  mergedSeen: optional(isBoolean),
  mergedMove: optional(isMergedMove),
  originBase: optional(isText),
  succeededFrom: optional(isText),
  succession: optional(value => matches(value, successionChecks)),
  updating: optional(value => matches(value, { branchId: isText })),
  archivedAt: optional(isNumber),
  deleted: optional(isTrue),
  archivedSeen: optional(isTrue),
  locked: isBoolean,
  verifiedAt: isNumber
} satisfies Record<keyof TaskEntry, FieldCheck>;

/**
 * 存储里的一条还原成条目；没有、不是 JSON、不是对象或形状不全（存储里的值不可信：旧版本遗留、被改写）时为 undefined——下游直接读
 * `entry.context.teamId`、`entry.unpushed` 这些字段，不合规的值不能交出去。字段逐一按类型核对，可选字段允许缺省。
 */
function parseEntry(value: string | null): TaskEntry | undefined {
  if (value === null) return undefined;
  try {
    const entry: unknown = JSON.parse(value);
    return matches(entry, entryChecks) ? (entry as TaskEntry) : undefined;
  } catch {
    return undefined;
  }
}

/** 首次载入的进度（ADMIN-US-239）：已载入的版本数与要下载的版本总数（服务端不给剩余数时为 null）。 */
export interface SpaceLoadProgress {
  readonly loaded: number;
  readonly total: number | null;
}

/** 空间级记录的作用域：用户 × 团队 × 应用。 */
export interface SpaceScope {
  readonly userId: string;
  readonly teamId: string;
  readonly appId: string;
}
/** 此设备上一个身份进入过的工作台。 */
export interface WorkbenchRecord {
  readonly teamId: string;
  readonly appId: string;
  readonly name: string;
}
/** 身份进入过的工作台的存储键。 */
const workbenchKey = (userId: string) => `admin-collaboration-workbench-v1:${JSON.stringify([userId])}`;
/** 身份主动退出了工作台的标记的存储键（ADMIN-US-272）。 */
const leftKey = (userId: string) => `admin-collaboration-left-v1:${JSON.stringify([userId])}`;
/** 身份的锁定戳（{@link TaskLedger.lockStamp}）的存储键：不在分支条目的键前缀下，列出条目时不会碰到它。 */
const lockStampKey = (userId: string) => `admin-collaboration-lock-stamp-v1:${JSON.stringify([userId])}`;
/** 上次在线读到的主干保护（ADMIN-US-243）：策略修订号、阶段配置与读取时间（毫秒时间戳）。 */
export interface CachedProtection {
  readonly version: number;
  readonly stages: readonly Stage[];
  readonly keepApprovals?: boolean;
  readonly readAt: number;
}
/**
 * 我名下的一条云端分支（ADMIN-US-252）：云端标识、名称与上次在线时的状态。`succeeded` 是已被接替、此设备上还有内容而照列的原分支
 * （ADMIN-US-256 步骤三）。
 */
export interface RemoteBranch {
  readonly id: string;
  readonly name: string;
  readonly state: 'pushed' | 'in-review' | 'merged' | 'succeeded';
}
/** 存储里读出的一条云端分支形状是否完整。 */
function isRemoteBranch(value: unknown): value is RemoteBranch {
  if (!value || typeof value !== 'object') return false;
  const { id, name, state } = value as Partial<Record<keyof RemoteBranch, unknown>>;
  return (
    typeof id === 'string' &&
    typeof name === 'string' &&
    (state === 'pushed' || state === 'in-review' || state === 'merged' || state === 'succeeded')
  );
}
/** 工作台级「我名下的云端分支」的存储键。 */
const remoteBranchesKey = (scope: SpaceScope) =>
  `admin-collaboration-remote-branches-v1:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;
/** 空间级主干保护缓存的存储键。 */
const protectionKey = (scope: SpaceScope) =>
  `admin-collaboration-protection-v1:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;
const isTextList = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === 'string');
/** 一个阶段的形状是否完整（存储里的值不可信）。 */
function isStage(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const { id, name, minimum, reviewers, after } = value as Partial<Record<keyof Stage, unknown>>;
  return (
    typeof id === 'string' &&
    typeof name === 'string' &&
    typeof minimum === 'number' &&
    isTextList(reviewers) &&
    isTextList(after)
  );
}
/** 存储里读出的主干保护缓存形状是否完整。 */
function cachedProtection(value: unknown): value is CachedProtection {
  if (!value || typeof value !== 'object') return false;
  const { version, stages, readAt } = value as Partial<Record<keyof CachedProtection, unknown>>;
  return typeof version === 'number' && typeof readAt === 'number' && Array.isArray(stages) && stages.every(isStage);
}
/** 空间级本机主干头的存储键。 */
const mainHeadKey = (scope: SpaceScope) =>
  `admin-collaboration-main-head-v1:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;
/** 空间级拉取进行中标记的存储键。 */
const pullOriginKey = (scope: SpaceScope) =>
  `admin-collaboration-pull-origin-v1:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;
/** 空间级恢复进行中标记的存储键（ADMIN-US-258）。 */
const restoringKey = (scope: SpaceScope) =>
  `admin-collaboration-restoring-v1:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;
/** 工作台级上次打开时间的存储键（ADMIN-US-234）。 */
const openedKey = (scope: SpaceScope) =>
  `admin-collaboration-opened-v1:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;
/** 落盘的数据模式清单的键前缀（格式版本）。 */
const schemaPrefix = 'admin-collaboration-schema-v1:';
/** 一个版本的数据模式清单的存储键。 */
const schemaKey = (scope: SpaceScope, version: number) =>
  `${schemaPrefix}${JSON.stringify([scope.userId, scope.teamId, scope.appId, version])}`;
/** 当前数据模式版本的存储键。 */
const schemaVersionKey = (scope: SpaceScope) =>
  `admin-collaboration-schema-version-v1:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;
/** 可写地打开过副本的应用编号的键前缀（ADMIN-US-292 AC#8）。 */
const copySchemaPrefix = 'admin-collaboration-copy-schema-v1:';
/**
 * 可写地打开过副本的应用编号的存储键。
 *
 * @param scope - 用户 × 工作台
 * @returns 存储键
 */
export const copySchemaKey = (scope: SpaceScope): string =>
  `${copySchemaPrefix}${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;
/**
 * 是不是 {@link copySchemaKey}：另一个标签页写下它时，本页经 `storage` 事件得知副本换了应用。
 *
 * @param key - `storage` 事件的键
 * @returns 是它时为 true
 */
export const isCopySchemaKey = (key: string): boolean => key.startsWith(copySchemaPrefix);
/** 空间级首次载入标记的存储键。 */
const spaceKey = (scope: SpaceScope) =>
  `admin-collaboration-space-loaded-v1:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;
/** 空间级首次载入进行中标记（载入前激活的分支，ADMIN-US-239）的存储键。 */
const loadOriginKey = (scope: SpaceScope) =>
  `admin-collaboration-load-origin-v1:${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;

/** 分支条目的键前缀（格式版本）。 */
const entryPrefix = 'admin-collaboration-branch-v1:';
/** 一条分支条目的存储键：格式版本加上下文的比较键。 */
const entryKey = (context: Context) => `${entryPrefix}${contextKey(context)}`;
/** 一个用户全部条目的键前缀：比较键的 JSON 数组以用户开头。 */
const userPrefix = (userId: string) => `${entryPrefix}${JSON.stringify([userId]).slice(0, -1)},`;
