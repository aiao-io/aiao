// 只取这四个：React 侧的容器就是「普通只读值」，于是 `WorkingTreeResource` 能直接由核心的
// 两个类型交出来，不必逐字段重抄一遍签名。Angular / Vue 各自把二十一格套进 `Signal` /
// `ComputedRef`，只能展开写 —— 那是容器形态的差异，不是 API 的差异。
//
// 这条差异在 T110 上兑现了一次：`restore()` / `restoreSession()` 进核心之后，本端一个字段都
// 不用加，另外两端各要补两格状态、两个方法声明与两行 computed。
import {
  createWorkingTreeCommands,
  WORKING_TREE_INITIAL_ASYNC_STATES,
  type WorkingTreeAsyncStates,
  type WorkingTreeCommands
} from '@aiao/rx-plugin-working-tree';
import { useAiaoRx } from '@aiao/rx-react';
import { useCallback, useMemo, useState } from 'react';

/**
 * 二十一格状态连同产生它的入口：换库后旧入口的写回凭 `entry` 识别并丢弃。
 *
 * @remarks
 * `entry` 每建一次 slot 新建一个对象，不拿库本身当身份：A→B→A 回到同一个库对象时
 * 库身份重新相等，首次 A 入口迟到的结果会混进第二次 A 入口，覆盖它已完成的查询。
 */
interface WorkingTreeSlot {
  readonly database: ReturnType<typeof useAiaoRx>;
  readonly entry: object;
  readonly states: WorkingTreeAsyncStates;
}

const openSlot = (database: ReturnType<typeof useAiaoRx>): WorkingTreeSlot => ({
  database,
  entry: {},
  states: WORKING_TREE_INITIAL_ASYNC_STATES
});

/**
 * {@link useWorkingTree} 在当前 render 返回的工作树入口。
 *
 * @remarks
 * 二十一个状态字段与核心的 `WorkingTreeAsyncStates` 一一对应，取值就是普通只读值，可以直接
 * 解构。二十一个方法的签名与插件包 `WorkingTreeManager`（`switchBranch` 那一个是 `VersionManager`）
 * 上的同名方法完全一致 —— 入参与返回值用的都是 `@aiao/rx-plugin-working-tree` 那一份类型，
 * 本包**不重定义**（tri-framework-api.md §1）。
 *
 * 方法**引用稳定**（同一个库跨 render 复用同一组闭包），因此可以安全地放进 `useEffect`
 * / `useMemo` 的依赖数组；状态字段则随每一次相位变化产生新对象，这正是重渲染的触发源。
 *
 * 三端等价实现：Angular `useWorkingTree()`（`Signal`）、Vue `useWorkingTree()`
 * （`ComputedRef`），字段名、方法名与语义完全一致，只是容器形态不同。`AiaoRxProvider` 换了库时
 * 二十一格回到初态，旧库迟到的结果丢弃；Angular / Vue 的入口绑定创建时的库，换库靠重建组件。
 *
 * `restore()` 的五个被拒成因走**返回值**而不是异常，`restoreState` 因此也**没有 empty**：
 * 「被拒」与「一条都没恢复」都是结果，不是「没有结果」。`restoreSessionState` 的空则只有一个
 * 含义 —— 当前分支没有未结束的恢复会话；`conflicted` 的会话照样**不是**空，它仍占着唯一索引、
 * 仍拦着下一次恢复。
 *
 * `switchBranch(branchId, options?)` 的 `WorkingTreeSwitchBranchOptions` 由 T123 接进来：
 * 不传第二参时与今天逐字节一致（无条件切换），`{ requireClean: true }` 在工作树非空时**抛**
 * `WorkingTreeDirtyError` —— 被拒不是返回值，因为那一刻分支根本没切。
 *
 * `importCommits(commits, options)` / `exportCommits(options?)` 由 US-319 接进来：导入的十种被拒成因
 * （`not_fast_forward`、`fingerprint_mismatch`、`precondition_mismatch` 等）走**返回值**，`importCommitsState` 因此**没有 empty**，成功与否
 * 都重读一次 status（HEAD 快进过，或面板上那份凭据已经过期）；`exportCommitsState` 的空只有一个含义——那个提交之后
 * 这条分支上没有新提交，上传逻辑据此跳过一轮。导入的提交不经 `commits$` 发事件。
 *
 * @public
 */
export type WorkingTreeResource = Readonly<WorkingTreeAsyncStates> & WorkingTreeCommands;

/**
 * 读写当前数据库的工作树。
 *
 * @returns 见 {@link WorkingTreeResource}
 * @throws 组件树中没有 Provider、Provider 没拿到 `db`、异步 source 尚未就绪时各抛一条
 *   不同的文案；异步 source 创建失败时原样抛出创建异常（与 `useAiaoRx` 同语义）
 *
 * @example
 * ```tsx
 * const tree = useWorkingTree();
 *
 * useEffect(() => void tree.status().catch(() => undefined), [tree.status]);
 *
 * if (tree.statusState.phase === 'empty') return <span>没有未提交的改动</span>;
 * if (tree.statusState.phase === 'success') {
 *   return <span>{tree.statusState.value.entryCount} 条未提交</span>;
 * }
 * return null;
 * ```
 *
 * @remarks
 * **创建入口本身一次 IO 都不发**：二十一格初值全是 `idle`，只有真的调了方法才会去读库。
 * 挂上就查会让每个只想拿到 `commit()` 的组件在挂载时白发一轮查询 —— 而 React 下这还会
 * 在 `StrictMode` 里变成两轮。
 *
 * **`statusState` 只在命令之后更新**：经本入口的命令之后重读。要随每次写入（含别的标签页、直接走 `entity.save()` 的写入）
 * 自动更新的状态，用 `useWorkingTreeStatus()` 订阅核心的 `workingTree.status$`（US-330）。
 *
 * 状态用 `useState` 而不是 `useSyncExternalStore`：状态源就在 React 里（本 hook 自己的
 * 命令产生它），不是外部 store，没有撕裂可言。
 *
 * 数据库取不到时**抛错而不是**返回一份「一切干净」的默认值：那会把「入口没接上」
 * 伪装成「没有未提交变更」，恰好是最需要出声的时候不出声。
 *
 * @public
 */
export const useWorkingTree = (): WorkingTreeResource => {
  // 取整个库而不是解构 `workingTree`：清单第十一项 `switchBranch` 挂在 `versionManager` 上，
  // 两个入口都由命令层去取（见 `createWorkingTreeCommands` 的同名注记）。
  const database = useAiaoRx();
  // RV-069：状态与产生它的库绑在同一份 state 里。库身份变了就在本次 render 收回初态
  // （React 认可的「渲染期调整状态」写法，不会闪一帧旧库状态）；旧库命令晚到的写回在
  // updater 里比对归属，不是当前库就原样丢弃。不用 ref 记「最新库」：渲染期写 ref 在
  // 并发渲染被丢弃时会与已提交的库错位，旧库命令的结果从此全被吞掉。
  const [slot, setSlot] = useState<WorkingTreeSlot>(() => openSlot(database));
  if (slot.database !== database) setSlot(openSlot(database));
  const { entry } = slot;

  // 函数式更新：命令的闭包活得比某一次 render 长，读 `states` 会读到发起那一刻的旧值，
  // 于是两个并发的命令里后写的那个会把先写的那格覆盖回去。
  const patch = useCallback<Parameters<typeof createWorkingTreeCommands>[1]>(
    (key, state) =>
      setSlot(current =>
        current.entry === entry ? { ...current, states: { ...current.states, [key]: state } } : current
      ),
    [entry]
  );
  const commands = useMemo(() => createWorkingTreeCommands(database, patch), [database, patch]);

  return useMemo(() => ({ ...slot.states, ...commands }), [slot.states, commands]);
};
