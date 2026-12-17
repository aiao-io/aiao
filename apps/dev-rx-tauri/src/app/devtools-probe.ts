/**
 * @fileoverview 主 WebView 侧的 DevTools 握手探针（US-905 阶段 1 AC#1 / AC#2）。
 *
 * @module devtools-probe
 */

/**
 * 探针结果，与 `src-tauri/src/selfcheck.rs` 的 `DevToolsProbe`
 * （serde `rename_all = "camelCase"`）逐字对应。
 *
 * @remarks
 * 字段名漂了的表现是 serde 反序列化失败 → `invoke` 被拒 → 没有报告 → 只能等 60s 看门狗，
 * 与 `SelfCheckOutcome` 上那条注释同一个坑。Rust 侧有一条单测把这份形状钉住。
 */
export interface DevToolsProbeResult {
  /** 调试窗口发过来的 v2 帧类型，按首次出现排序、已去重。 */
  readonly panelFrameTypes: string[];
  /** 每一轮握手读到的 session id，按发生顺序；没握上手时为空数组。 */
  readonly sessionIds: string[];
  /** 是否在预算内看到了 `HANDSHAKE_ACK`。 */
  readonly handshakeCompleted: boolean;
  /** 冒名窗口活着期间被中继按 label 拒掉的帧数（AC#3）。 */
  readonly relayRejected: number;
  /** 调试窗口里的 wire 驱动跑出来的结论（阶段 2）；没装驱动或没跑完时缺席。 */
  readonly native?: DevToolsNativeProbeResult;
}

/**
 * 真实双窗口链路上的 wire 结论（US-905 阶段 2），与 `selfcheck.rs` 的
 * `DevToolsNativeProbe` 逐字对应。
 *
 * @remarks
 * 全是**结果码**不是数据：判据要的是「这条操作在真实链路上答了什么」，而回显路径或字节
 * 会把诊断报告变成一条泄漏通道（AC#13 明写响应不得含这些）。
 */
export interface DevToolsNativeProbeResult {
  /** 驱动是否等到了握手；`false` 时其余字段无意义。 */
  readonly sessionSeen: boolean;
  /** `files.list` 的结果码。 */
  readonly filesList?: string;
  /** `files.list` 读到的条目数；`-1` 表示这次没读到结果。 */
  readonly filesEntryCount?: number;
  /**
   * 驱动动手之前，它留在盘上的那个目录是否**已经**在 `files.list` 的结果里（AC#15）。
   *
   * @remarks
   * 跨重启的判据就是它：同一个应用数据目录跑两次，第一次是 `false`、第二次是 `true`，
   * 而这条观察经的是真实 `invoke` → Rust 中继 → native host，不是 e2e 自己去看磁盘。
   * 只有**第一遍**驱动的这个值有意义，见 {@link DevToolsHandshakeWatcher.waitForNative}。
   */
  readonly keptDirSeen?: boolean;
  /** `database.query` 的结果码（AC#9 的数据面一半）。 */
  readonly databaseQuery?: string;
  /**
   * 经 wire 读到的启动记录行数；`-1` 表示这次没读到结果。
   *
   * @remarks
   * 与报告里的 `launchCount` 对照：那一个是应用自己经 repository 数出来的，这一个是面板经
   * 真实 transport 数出来的。两者相等才说明面板看到的确实是同一份数据，而不是某个替身。
   */
  readonly launchRowCount?: number;
  /** 强制 `settings.export` 的结果码。 */
  readonly settingsExport?: string;
  /** 未声明的 `settings.clear` 的结果码。 */
  readonly settingsClear?: string;
  /** 伪造 session 的同一条请求的结果码。 */
  readonly forgedSession?: string;
  /** 新建目录的结果码；只读档下与「操作没声明」同码，判别力在磁盘上。 */
  readonly createDirectory?: string;
  /** 删除的结果码。 */
  readonly deleteEntry?: string;
  /**
   * 多块上传的结果码（AC#10 的字节面）。
   *
   * @remarks
   * `ok` 只说明**帧已发出**：成功的上传在 wire 上是静默的，`TRANSFER_COMPLETE` 之后
   * connector 什么都不回。「确实提交了、且提交的正是那些字节」由 {@link bytesMatch} 与
   * e2e 自己读盘各证一遍。
   */
  readonly uploadBytes?: string;
  /** 那次上传实际发出的 `TRANSFER_CHUNK` 帧数；`-1` 表示没走到那一步。 */
  readonly uploadChunks?: number;
  /** 把刚上传的文件读回来的结果码；上传没成立时复述上传的码。 */
  readonly downloadBytes?: string;
  /** 读回来的字节与送出去的是否逐字节相同。 */
  readonly bytesMatch?: boolean;
  /** 零字节上传的结果码（AC#10 的边界用例）。 */
  readonly emptyUpload?: string;
  /** `path: '..'` 的上传的结果码；恒为 `invalid_path`。 */
  readonly escapedUpload?: string;
  /** 送了一块真实字节之后取消的那次上传的结果码。 */
  readonly cancelledUpload?: string;
  /** 取消之后再去下载那个路径的结果码；必须是 `resource_not_found`。 */
  readonly cancelledFile?: string;
  /**
   * 全部动作跑完时，存储根里还剩几个 host 的未提交临时文件（`.rx-tmp`）。
   *
   * @remarks
   * 经 wire 数而不是让 e2e 事后读盘，理由与 {@link cancelledFile} 同源：AC#10 问的是
   * **面板看得到什么**。而这一数必须发生在**进程还活着的时候**——自检一上报 Rust 就
   * `app.exit`，报告写出之后再没有任何一条通往 provider 的路。
   */
  readonly tempResidue?: number;
  /**
   * HANDSHAKE 帧里按域报的 provider kind（database/files/settings）。
   *
   * @remarks
   * 驱动从协商帧的 `capabilities.descriptors` 里取，不另开通道。真实档是
   * `rx` / `native-files` / `sqlite`；fake 档断言镜像这份能力面；VFS 强制档下
   * `files` / `settings` 换成 `opfs` 或 `idb`（idb 下 `files` 缺席——不宣告是现状行为）。
   */
  readonly descriptorKinds?: Record<string, string> | null;
  /** 同上，按域报的 runtime；真实档三个域都是 `tauri`。 */
  readonly descriptorRuntimes?: Record<string, string> | null;
  /** snapshot 走查首页的结果码；真实档与 fake `ok` 档为 `ok`。 */
  readonly snapshotFirstPage?: string;
  /** 翻页到 complete 的结果码。 */
  readonly snapshotComplete?: string;
  /** 走查读到的记录总数；`-1` 表示没走到那一步。 */
  readonly snapshotRecords?: number;
  /** 双开之后旧 cursor 翻页的结果码；必须被按 `snapshot_expired` 拒掉。 */
  readonly snapshotExpired?: string;
  /** 越界 pageSize（0）的结果码；`invalid_message`。 */
  readonly snapshotInvalidPageSize?: string;
  /** `database.query` 配 `limit: 0` 的结果码；`invalid_path`。 */
  readonly queryLimitZero?: string;
  /** `database.query` 配 `limit: 1001` 的结果码；`invalid_path`。 */
  readonly queryLimitHuge?: string;
  /** `database.query` 配非整数 limit 的结果码；`invalid_path`。 */
  readonly queryLimitFraction?: string;
  /** `database.get-branches` 的结果码（AC#9 的 branch 半边）。 */
  readonly branchesList?: string;
  /** 读到的分支数；`-1` 表示这次没读到结果。 */
  readonly branchCount?: number;
  /** 切到当前已激活分支的结果码；no-op 也必须答 `ok`。 */
  readonly branchSwitch?: string;
  /** 声明尺寸 2^53 的上传在 wire 上的结果码；`transfer_size_exceeded`。 */
  readonly uploadHugeSize?: string;
  /** 非法 base64 chunk 的结果码；`payload_encoding_invalid`。 */
  readonly invalidChunk?: string;
  /** `events` 订阅的结果码；真实档与 fake 档都是 `ok`。 */
  readonly eventsSubscribe?: string;
  /** 订阅期间收到的 `EVENT` 帧数。 */
  readonly eventFrames?: number;
  /**
   * `database.inspect` 的结果码；只有 fake 档有——注入的是 Rust 侧 `NotConnected` 的
   * 映射码 `provider_unavailable`，证明 fake 集合上的错误也走共享映射。
   */
  readonly databaseInspect?: string;
  /** 下载播种文件读回的字节数；fake 档为 700，真实档由 {@link DevToolsNativeProbeResult.downloadBytes} 覆盖。 */
  readonly downloadByteCount?: number;
  /** 驱动自身失败时的原因。 */
  readonly failure?: string | null;
}

/**
 * Rust 中继投递到本窗口的事件名，与 `lib.rs` 的 `devtools_message` 里
 * `target.emit("devtools:message", …)` 一致。
 *
 * @remarks
 * 写死而不从 transport 里 import：探针订阅的是**与 connector 并列**的一条独立监听，
 * 借 transport 的常量会让人以为探针复用了它的状态。
 */
const DEVTOOLS_EVENT = 'devtools:message';

/**
 * 调试窗口里的 wire 驱动汇报结论用的事件名，与 `devtools_driver.js` 的 `RESULT_EVENT` 一致。
 *
 * @remarks
 * 与帧通道分开：驱动的结论不是协议帧，混进 `devtools:message` 会让 `panelFrameTypes`
 * 多出一个不存在的「帧类型」，而那份列表是 AC#2 的证据。
 */
const DRIVE_RESULT_EVENT = 'devtools:drive-result';

/**
 * 等握手的预算。
 *
 * @remarks
 * 必须**明显小于** `selfcheck.rs` 的 60s 看门狗：探针耗满预算只是「这次没握上手」，
 * 应当照常出一份写着 `handshakeCompleted: false` 的报告；让它把看门狗拖到期的话，
 * 拿到的是一份 `timedOut`，而那与「前端整个挂死」无法区分。
 */
const HANDSHAKE_BUDGET_MS = 20_000;

/** `listen()` 的最小接口；参数化是为了让单测不必起一个真实 Tauri 运行时。 */
export interface DevToolsEventSurface {
  listen: <T>(event: string, handler: (message: { payload: T }) => void) => Promise<() => void>;
}

/** 一帧 v2 信封里探针关心的两个字段。 */
interface PanelFrame {
  readonly type?: unknown;
  readonly payload?: { readonly sessionId?: unknown } | null;
}

/** 已经在收帧的观察者。 */
export interface DevToolsHandshakeWatcher {
  /**
   * 等到指定基线之后的一轮握手完成，或预算耗尽。
   *
   * @param budgetMs - 预算，默认 {@link HANDSHAKE_BUDGET_MS}。
   * @param afterSessionCount - 动作开始前的握手轮数；默认取调用时的轮数，启动等待显式传 0。
   * @returns 已经握上手的轮数（等于 `sessionIds.length`）。
   *
   * @remarks
   * 可以多次调用：AC#4 要先等第一轮，回收窗口，再等第二轮。
   */
  waitForHandshake: (budgetMs?: number, afterSessionCount?: number) => Promise<number>;
  /**
   * 等调试窗口里的驱动汇报一次结论（阶段 2）。
   *
   * @param budgetMs - 预算，默认 {@link HANDSHAKE_BUDGET_MS}。
   * @returns **第一条**结论；一条都没有时退回最近一条阶段打点；连打点都没有为 `undefined`。
   *
   * @remarks
   * 驱动自己也有预算，且**等不到握手也会汇报**（`sessionSeen: false`）。所以这里等到
   * `undefined` 只有一个意思：驱动根本没装上——那与「装上了但没跑通」是两个结论。
   *
   * ## 为什么取第一条而不是最新一条
   *
   * 只有第一条的**前置条件是已知的**：那时这个进程还没碰过存储。后来的任何一条都在一个
   * 被前面改过的世界里观察，「重启之后那个目录还在」与「本进程刚把它建出来」在它眼里
   * 完全同形，AC#15 的跨重启比对因此没有判别力。
   *
   * 这一条曾经是**必须**的：探针为 AC#4 把调试窗口关掉再以同 label 重开，而重开的那扇窗
   * 带着同一份注入脚本，于是一个进程里驱动跑两代。那份注入现在停了（`lib.rs` 的
   * `rx_devtools_recycle_window` 重开时不再带驱动，理由是第二代会把 e2e 要核对的目录
   * 删在半路），一个进程因此只跑一代。规则留着不动：它写的是「哪一条观察算数」，
   * 而那与「现在恰好只有一条」是两件事。
   *
   * 退回打点**不是**在编一份默认值：那是仅有的一条真实观察，且带着 `stage:` 前缀，
   * 与结论分得很开。
   */
  waitForNative: (budgetMs?: number) => Promise<DevToolsNativeProbeResult | undefined>;
  /** 退订并交出快照。 */
  settle: () => DevToolsProbeResult;
}

/**
 * **立刻**开始收调试窗口发过来的帧。
 *
 * @param surface - 事件订阅面（生产调用传 `@tauri-apps/api/event` 的 `listen`）。
 * @returns 观察者；调用方在需要结果的时刻再 {@link DevToolsHandshakeWatcher.settle}。
 *
 * @remarks
 * ## 为什么必须「先订阅、后等待」而不是到点才订阅
 *
 * **实测踩过**：探针原本排在启动链最后，等到它调用 `listen()` 时握手早已结束——而 Tauri 的
 * 事件不重放，于是主窗口一帧都收不到，报告里是 `panelFrameTypes: []`。那个失败形态与
 * 「调试窗口根本没建起来」完全一样，极易误判。
 *
 * 调试窗口是 Rust 在 `setup()` 里与主窗口一起建的，它的面板什么时候完成协商，与主窗口这边
 * 建库多快没有任何关系。所以订阅必须发生在**应用 bootstrap 的最早处**，等待才放在启动链末尾。
 *
 * ## 为什么订阅的是与 connector 同一条事件
 *
 * Rust 中继按窗口 label 定向投递：调试窗口发出的帧被 `emit` 到 `main`。所以主 WebView 上
 * 挂一个监听，看到的就是**调试窗口经真实 Rust 中继送达的原帧**——不是 connector 的内部状态，
 * 也不是某个替身。收到 `HANDSHAKE_ACK` 一次性证明四件事：调试窗口真的建起来了、
 * 它加载的是共享面板、面板协商到了 v2、帧走完了真实中继。
 *
 * 不去读 connector 的状态：那需要它暴露一个只为测试存在的观察口，而这条监听用的是 Tauri
 * 的公开事件 API，产品代码一行不动。
 */
export const watchDevToolsHandshake = (surface: DevToolsEventSurface): DevToolsHandshakeWatcher => {
  const seen: string[] = [];
  const sessionIds: string[] = [];
  // 每等一轮就换一个 resolver：AC#4 要连等两轮，共用一个 promise 的话第二轮会立刻返回。
  let arrived: (() => void) | undefined;

  // 只留**第一条结论**。理由见 `waitForNative` 的说明：后面几遍观察到的世界已经被前面几遍
  // 改过，它们的观察不是独立证据。
  let native: DevToolsNativeProbeResult | undefined;
  // 最近一条阶段打点，只在一条结论都没有时才顶上去（那时它是仅有的观察）。
  let beacon: DevToolsNativeProbeResult | undefined;
  let nativeArrived: (() => void) | undefined;
  const driveSubscription = surface.listen<DevToolsNativeProbeResult>(DRIVE_RESULT_EVENT, message => {
    if (isStageBeacon(message.payload)) {
      // 打点不结束等待：它也是一条汇报，先到先得的话等待会拿着 `stage:booted` 提前返回，
      // 而那份「结论」里每个字段都是 undefined——与「驱动压根没跑」长得一模一样。
      // 这条竞态实测发生过：同一份代码一次红一次绿。
      beacon = message.payload;
      return;
    }
    if (native !== undefined) return;
    native = message.payload;
    nativeArrived?.();
  });

  const subscription = surface.listen<string>(DEVTOOLS_EVENT, event => {
    // 中继原样透传的是一个 JSON 字符串（`TauriTransportService.postFrame` 里 stringify 的那份）。
    // 解不动就当作「这一帧不是 v2 信封」跳过——探针不替协议层做判定。
    const frame = parseFrame(event.payload);
    if (frame === null) return;
    const type = typeof frame.type === 'string' ? frame.type : null;
    if (type === null) return;
    if (!seen.includes(type)) seen.push(type);
    const candidate = frame.payload?.sessionId;
    // 同一个 session 的 ACK 只记一次：重连时面板可能重发，而 AC#4 数的是**不同身份**的轮数。
    if (type === 'HANDSHAKE_ACK' && typeof candidate === 'string' && !sessionIds.includes(candidate)) {
      sessionIds.push(candidate);
      arrived?.();
    }
  });

  return {
    waitForHandshake: async (
      budgetMs: number = HANDSHAKE_BUDGET_MS,
      afterSessionCount: number = sessionIds.length
    ): Promise<number> => {
      // `wanted` 必须在 await 之前按动作前基线计算；省略基线时才取调用时的轮数。
      // 放在 `await subscription` 之后算的话，等待期间到达的那一轮会把基数一起抬高，
      // 于是这次等待永远等的是「再下一轮」——表征是第二轮稳定超时，而第一轮好好的。
      const wanted = afterSessionCount + 1;
      await subscription;
      const next = new Promise<void>(resolve => {
        arrived = () => {
          if (sessionIds.length >= wanted) resolve();
        };
        // 订阅落定与装上 resolver 之间也可能到帧，所以立刻自查一次。
        arrived();
      });
      await Promise.race([next, delay(budgetMs)]);
      arrived = undefined;
      return sessionIds.length;
    },
    waitForNative: async (budgetMs: number = HANDSHAKE_BUDGET_MS): Promise<DevToolsNativeProbeResult | undefined> => {
      await driveSubscription;
      if (native === undefined) {
        const arrival = new Promise<void>(resolve => {
          nativeArrived = resolve;
        });
        await Promise.race([arrival, delay(budgetMs)]);
        nativeArrived = undefined;
      }
      return native ?? beacon;
    },
    settle: (): DevToolsProbeResult => {
      void subscription.then(unlisten => unlisten());
      void driveSubscription.then(unlisten => unlisten());
      // `relayRejected` 由调用方在拿到冒名窗口探测结果后补上：那件事发生在观察者之外。
      return {
        panelFrameTypes: [...seen],
        sessionIds: [...sessionIds],
        handshakeCompleted: sessionIds.length > 0,
        relayRejected: 0,
        native: native ?? beacon
      };
    }
  };
};

/**
 * 把主窗口刷新前后的两份快照合成一份（AC#5）。
 *
 * @param before - 刷新前存进 `sessionStorage` 的那一份。
 * @param after - 刷新后新观察者的快照。
 * @returns 合并结果。
 *
 * @remarks
 * 四个字段各有各的合并规则，都不是「取新的」：
 *
 * - **帧类型**并集去重、按首次出现排序——两侧看到的是同一扇窗口的不同时段；
 * - **session id** 顺次接上：AC#4 数的是轮数，两侧不可能重号（新一轮必是新身份）；
 * - **拒帧数**只认刷新前那一份：冒名窗口整趟发生在刷新之前，刷新后的观察者数不到它；
 * - **握手完成**取或：写成与的话，「刷新后没重连」会把第一轮确实握上了这条事实一起抹掉；
 * - **wire 结论**只认刷新前那一份，见下。
 *
 * ## 为什么结论不取刷新后的那一条
 *
 * 驱动的观察全部发生在刷新**之前**（`probeDevToolsWindow` 先 `waitForNative()` 才回收、
 * 才刷新），所以刷新后的观察者手上不该有任何结论。取「刷新前那一份」因此是照实合并，
 * 不是在两份里挑一份。
 *
 * 刷新前一条都没有时就报没有，不拿刷新后掉队的那份充数：「这一代没跑出结论」与「另一代
 * 跑出来了」是两件事，混进同一格之后没人能反推回去。
 */
export const mergeDevToolsProbeRounds = (
  before: DevToolsProbeResult,
  after: DevToolsProbeResult
): DevToolsProbeResult => ({
  panelFrameTypes: [...new Set([...before.panelFrameTypes, ...after.panelFrameTypes])],
  sessionIds: [...before.sessionIds, ...after.sessionIds],
  relayRejected: before.relayRejected,
  native: before.native,
  handshakeCompleted: before.handshakeCompleted || after.handshakeCompleted
});

/** 解析中继投来的 JSON 字符串；不是对象就返回 `null`。 */
function parseFrame(raw: string): PanelFrame | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as PanelFrame) : null;
  } catch {
    return null;
  }
}

/**
 * 这条汇报是不是阶段打点而非结论。
 *
 * @param result - 驱动送来的一条汇报。
 * @returns 是打点时为 `true`。
 *
 * @remarks
 * 打点复用 `failure` 字段（前缀 `stage:`）而不是另加一个键：报告 schema 因此不必为
 * 调试设施多开一格，而跑通时这个字段本来就是 `null`。
 */
const isStageBeacon = (result: DevToolsNativeProbeResult): boolean =>
  typeof result.failure === 'string' && result.failure.startsWith('stage:');

/** 到点即 resolve 的计时器。 */
const delay = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));
