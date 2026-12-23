import type { Value } from '../model.js';

/**
 * 内核的测试注入点：浏览器用例在页面加载之前（`page.addInitScript`）往 `globalThis` 的 {@link testPointsKey} 上挂一组函数，
 * 内核走到同名的步骤时调用它并等它结束。用例可以让它返回一个不会结束的 Promise，在这一步停住再关掉页面，模拟中途被打断；
 * 生产页面不挂这些函数，走到注入点即刻继续。
 */
export const testPointsKey = '__adminCollaborationTestPoints';

/**
 * 内核里可注入的步骤：
 * - `carry-written`：把已推送分支上的修改带到新分支（ADMIN-US-273）时，新分支已写入、原分支尚未放弃这些修改。
 * - `pull-landing`：拉取开始落地、尚未导入任何版本（ADMIN-US-250 AC#3、AC#4：延长落地或在落地途中关页面）。落地导入非激活的主干镜像
 *   （US-332），这一步库仍停在拉取前的位置上。
 * - `first-load-page`：首次载入读到一页版本之后、导入之前（ADMIN-US-239：停住以观察进度，或抛出存储空间不足以注入本机写入失败）。
 * - `push-commit`：页底推送确认之后存成版本（ADMIN-US-229 AC#6）之前：抛错以注入本机写入失败（不存版本、不发上传，修改原样保留）。
 * - `restore-switched`：恢复到主干上的某个版本（ADMIN-US-258）时，新分支已在本机主干头建好并切过去、尚未恢复也尚未登记进本机记录
 *   （AC#10：停住再关页面，模拟中途被打断；AC#6：抛错以注入恢复写入本机时失败）。
 * - `save-written`：保存即得名（ADMIN-US-249 AC#8）时，保存已写入、名称还没写进本机记录：停住再关页面，模拟写入与得名之间页面被关掉（下次进入补上名称）。
 * - `update-written`：更新分支（ADMIN-US-256）的第二段里，重放已写到新分支并核对过条数、本机记录尚未改指（已推送的分支也还没存成
 *   版本、没发接替登记）：停住再关页面，模拟中途被打断（下次进入撤回）；抛错以注入写入之后的失败（回退、零变化）。
 * - `switch-branch`：切到此设备已有的分支（ADMIN-US-249 AC#15）时，调平台切换分支之前：抛错以注入平台拒绝切换（位置与本机记录都不变）。
 * - `search-install`：带搜索插件连接工作台副本（ADMIN-US-247 AC#6）时，正在为搜索建立索引、连接之前：停住以观察「正在为搜索建立索引」，
 *   抛错以注入索引建立失败（随后不带搜索重开，搜索页写明暂不可用并给出重试）。
 * - `save-boundary`：经界面发起的保存（实体表单走实体管理器的 `save()`）进落库事务之前（ADMIN-US-250 AC#8，见 {@link offerSaveBoundary}）：
 *   停住，让另一个标签页在此期间完成拉取或切换分支；放行之后落库事务照常核对表单打开时记下的预期分支与记录基线（根 US-333、US-547）。
 * - `commit-graph`：工作台副本切入一条分支、在当前分支上存版本、放弃与导出版本之前（ADMIN-US-236 AC#3、AC#7），带着
 *   {@link CommitGraphTestDetail} 调用：抛出平台版本图损坏的那种错误（`code` 为 `commit_graph_corrupted`、带 `branchId`）以注入
 *   某条分支的版本记录损坏——与平台损坏时一样，切入、存版本、放弃与导出被拒，读状态与差异照常。浏览器里没有别的办法弄坏版本图。
 */
export type TestPoint =
  | 'carry-written'
  | 'commit-graph'
  | 'pull-landing'
  | 'first-load-page'
  | 'push-commit'
  | 'restore-switched'
  | 'save-boundary'
  | 'save-written'
  | 'search-install'
  | 'switch-branch'
  | 'update-written';

/**
 * 内核里可由用例调小的时限与上限：页面加载之前在 {@link testPointsKey} 的对象上以同名的键挂一个正数。
 * - `pull-stall-ms`：拉取时一页版本下载多久没有进展就按中途失败结束（ADMIN-US-250 AC#13）。
 * - `push-max-changes`、`push-max-bytes`：单个版本最多多少项变更、多少字节（ADMIN-US-229 AC#7：调小之后修改要分几批推送）。
 * - `app-schema-version`：本页作数的应用内置数据模式编号（ADMIN-US-246 AC#6、AC#7：同一份构建里模拟换过一版应用，见 `schema-gate.ts` 的
 *   `appSchemaVersion()`）。
 * - `my-changes-page-size`：「我的修改」页待拉取的版本每批多少行（ADMIN-US-231 AC#7：调小之后用几个版本按比例复验分批载入；待推送的修改清单是
 *   虚拟滚动、不分批，不受它影响）。
 * - `my-changes-overscan`：「我的修改」页修改清单在视口之外上下各多渲染几行，生产是 6（ADMIN-US-231 AC#20：调小之后用几条修改就能看到
 *   虚拟滚动的窗口）。
 * - `workspace-revision-poll-ms`：后台工作台修订号轮询间隔，也是 ↓N 没读成之后再读的间隔；用例可让它避开需要逐个核对请求的操作。
 */
export type TestLimit =
  | 'pull-stall-ms'
  | 'push-max-changes'
  | 'push-max-bytes'
  | 'app-schema-version'
  | 'my-changes-page-size'
  | 'my-changes-overscan'
  | 'workspace-revision-poll-ms';

/** `commit-graph` 注入点收到的现场：要做的操作与它针对的平台分支（切入时是目标分支，其余是当前分支）。 */
export interface CommitGraphTestDetail {
  readonly operation: 'switch' | 'commit' | 'discard' | 'export';
  readonly branchId: string;
}

/**
 * 走到一个测试注入点：页面上挂了同名的函数时带着现场调用它并等它结束，没有挂就立即结束。
 *
 * @param point - 步骤
 * @param detail - 交给注入函数的现场（只有个别注入点有）
 */
export async function reachTestPoint(point: TestPoint, detail?: CommitGraphTestDetail): Promise<void> {
  const hook = testPointHook(point);
  if (hook) await hook(detail);
}

/**
 * 页面上是否挂了这个注入点：现场要额外读库才能取得时，先问它，生产页面不为注入点多读一次。
 *
 * @param point - 步骤
 */
export function hasTestPoint(point: TestPoint): boolean {
  return testPointHook(point) !== null;
}

/** 页面上挂的同名注入函数；没有时为 null。 */
function testPointHook(point: TestPoint): ((detail: unknown) => unknown) | null {
  const points: unknown = Reflect.get(globalThis, testPointsKey);
  if (typeof points !== 'object' || points === null) return null;
  const hook: unknown = Reflect.get(points, point);
  return typeof hook === 'function' ? (hook as (detail: unknown) => unknown) : null;
}

/** 页面上挂没挂注入对象（用例在页面加载之前挂上；生产页面没有） */
const testPointsOffered = (): boolean => {
  const points: unknown = Reflect.get(globalThis, testPointsKey);
  return typeof points === 'object' && points !== null;
};

/**
 * 把经界面发起的保存停在落库边界的口子交给用例（ADMIN-US-250 AC#8）：页面加载之前挂了 {@link testPointsKey} 的对象时，让实体管理器的
 * `save()` 先走到注入点 `save-boundary` 并等它结束，再带原参数进落库事务。用例可以在点保存之前才放上 `save-boundary` 函数，
 * 让这一次保存停住、另一个标签页在此期间拉取或切换，再放行；没放这个函数时保存即刻照常进行。生产页面没有挂那个对象，什么都不动。
 *
 * @param manager - 工作台副本的实体管理器（`rx.entityManager`）
 *
 * @remarks
 * 停在事务之外：表单的预期分支在打开时已记下（`EntityWriteGuard`），放行之后的核对在落库事务里进行，停多久都不影响判定。
 */
export function offerSaveBoundary(manager: { save(...args: never[]): Promise<unknown> }): void {
  if (!testPointsOffered()) return;
  const save = manager.save.bind(manager) as (...args: unknown[]) => Promise<unknown>;
  Reflect.set(manager, 'save', async (...args: unknown[]) => {
    await reachTestPoint('save-boundary');
    return save(...args);
  });
}

/** 向浏览器用例提供主动核对远端状态的入口。 */
export function offerSyncCheck(check: () => Promise<boolean>): () => void {
  const points: unknown = Reflect.get(globalThis, testPointsKey);
  if (typeof points !== 'object' || points === null) return () => undefined;
  Reflect.set(points, 'check-sync', check);
  return () => {
    if (Reflect.get(points, 'check-sync') === check) Reflect.deleteProperty(points, 'check-sync');
  };
}

/**
 * 读一个可由用例调整的时限：页面上以同名的键挂了正的有限数时取它，否则取生产里的值。
 *
 * @param limit - 时限的名字
 * @param fallback - 生产里的值（毫秒）
 */
export function testLimit(limit: TestLimit, fallback: number): number {
  const points: unknown = Reflect.get(globalThis, testPointsKey);
  if (typeof points !== 'object' || points === null) return fallback;
  const value: unknown = Reflect.get(points, limit);
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * 内核里可由用例注入结果的平台调用：页面加载之前在 {@link testPointsKey} 的对象上以同名的键挂一个函数，它返回非 null 时内核把返回值当作
 * 这次调用的结果，不再调用平台；返回 null 时照常调用。
 * - `mirror-import`：拉取向主干镜像导入一页版本（ADMIN-US-230 AC#7）：返回平台 `importCommits()` 的拒绝结果（`{ ok: false, reason, … }`）
 *   以注入本机拒绝导入（本机主干的数据与云端版本的改前值对不上），零写入。
 */
export type TestOutcome = 'mirror-import';

/**
 * 取一个注入的结果：页面上挂了同名的函数时调用它并交回它的返回值，没有挂时为 null。返回值的形状由调用方核对。
 *
 * @param point - 平台调用
 * @returns 注入的结果；不注入时为 null
 */
export async function injectedOutcome(point: TestOutcome): Promise<unknown> {
  const points: unknown = Reflect.get(globalThis, testPointsKey);
  if (typeof points !== 'object' || points === null) return null;
  const hook: unknown = Reflect.get(points, point);
  return typeof hook === 'function' ? await (hook as () => unknown)() : null;
}

/** 一次直接写入的结果（{@link offerTestWrite}）：写进去的记录标识，以及写入前后本页记住的分支与库里的真实位置。 */
export interface TestWriteResult {
  readonly ids: readonly string[];
  /** 写入前本页记住的平台分支；没有打开分支时为 null */
  readonly before: string | null;
  /** 写入之后本页记住的平台分支（写入途中可能已经跟随到别处） */
  readonly after: string | null;
  /** 写入之后库里的真实位置 */
  readonly landed: string;
  /** 带了预期分支、被落库边界内的核对拒绝时是平台错误的名字（什么都没写，`ids` 里的记录不存在）；写进去了为 null */
  readonly rejected: string | null;
}

/** 写入时预期的分支（同 `team-database.ts` 的 `WriteExpectation`，这里不引用它，免得注入点依赖团队库）。 */
export interface TestWriteExpectation {
  readonly branchId: string;
  readonly activationRevision: number;
}

/**
 * 把「直接写入」交给用例：页面加载之前挂了 {@link testPointsKey} 的对象时，在它的 `write` 键上放一个函数，用例（`page.evaluate`）调它按实体名与
 * 字段值各写一条记录，不经界面、不经遮罩的任何拦截（ADMIN-US-250 AC#9：模拟绕过界面的写入）。
 * 第三个参数是写入时预期的分支（先在 `expected` 键上取得）：带上时写入在落库边界内核对它（根 US-333），对不上整笔拒绝、交回
 * `rejected`。`write-mirror` 键上的函数把记录写到主干镜像上（第三个参数为 false 时库回到原位置，为 true 时留在镜像上），交回记录标识
 * （ADMIN-US-236 AC#1、AC#2，ADMIN-US-250 AC#7：造出主干镜像上的本机修改；拉取落地不再切到镜像，US-332，用例在拉取停在 `pull-landing`
 * 时调它）。生产页面没有挂那个对象，什么都不放。
 *
 * @param write - 按实体名与各条记录的字段值写入的函数
 * @param expected - 交回此刻本页记住的位置作为预期分支的函数
 * @param writeMirror - 按实体名与各条记录的字段值写到主干镜像上的函数；第三个参数为 true 时库留在镜像上
 */
export function offerTestWrite(
  write: (
    entity: string,
    records: readonly Readonly<Record<string, Value>>[],
    expected?: TestWriteExpectation
  ) => Promise<TestWriteResult>,
  expected: () => Promise<TestWriteExpectation | null>,
  writeMirror: (
    entity: string,
    records: readonly Readonly<Record<string, Value>>[],
    stay: boolean
  ) => Promise<readonly string[]>
): void {
  const points: unknown = Reflect.get(globalThis, testPointsKey);
  if (typeof points !== 'object' || points === null) return;
  Reflect.set(points, 'write', write);
  Reflect.set(points, 'expected', expected);
  Reflect.set(points, 'write-mirror', writeMirror);
}
