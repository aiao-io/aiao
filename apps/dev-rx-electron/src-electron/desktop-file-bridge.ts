/**
 * @fileoverview US-504：主进程侧的桌面文件 host 接线。
 *
 * @remarks
 * 与 {@link module:desktop-sqlite-bridge} 分工一致：`@aiao/rx-adapter-electron/host`
 * 负责协议校验、原子提交与锁仲裁，本文件只补它刻意不管的两件事——文件根放在哪，
 * 以及某个窗口消失时该回收哪些会话。这两件事都只有宿主应用知道。
 *
 * 本文件不 import `electron`：窗口在这里被收窄成 {@link DesktopFileEventTarget}，
 * 于是会话生命周期能在 vitest 里用真实文件系统驱动，不必启动一个 Electron。
 *
 * @module desktop-file-bridge
 */

import {
  createElectronFileHost,
  isDesktopHostTemporaryName,
  type DesktopHostFileResponse
} from '@aiao/rx-adapter-electron/host';
import { mkdirSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { readDesktopHostRequestKind } from './desktop-host-request-guard.js';
import { denyDestroyedTarget, denyForeignSession, readSessionId } from './desktop-session-ownership.js';

/**
 * 文件内容在应用数据目录下的子目录名。
 *
 * @remarks
 * 与 `DESKTOP_DATABASE_DIRECTORY` 同级而不是套在它里面：两者的生命周期不同，
 * 库可以整个删掉重建而文件不该跟着没，分开放才回答得了「库多大」「文件多大」。
 *
 * 名字同样**不能**撞上 Chromium 在 userData 下自用的目录（`File System`、`databases`…）——
 * 它的存储层启动时会把目录里没有登记过的文件全部删掉，而我们的文件正是「没登记过的」，
 * 全程没有任何报错。改动前先看 `desktop-file-bridge.spec.ts` 的
 * 「文件目录名不与 Chromium 在 userData 下自用的目录重名」那条 —— 撞名单即红。
 */
export const DESKTOP_STORAGE_DIRECTORY = 'rx-files';

/**
 * 造一个解析文件存储根的函数。
 *
 * @remarks
 * 返回的是函数而不是路径字符串：Electron 下 `app.getPath('userData')` 在 `app.ready`
 * 之前拿不到，提前求值会把「还没准备好」永久固化成一个错的根。
 *
 * @param userDataPath - 应用数据目录，Electron 下即 `app.getPath('userData')`
 * @returns 供 host 使用的根解析函数；调用时按需创建目录
 */
export function createStorageRootResolver(userDataPath: string): () => string {
  const root = join(userDataPath, DESKTOP_STORAGE_DIRECTORY);
  return () => {
    mkdirSync(root, { recursive: true });
    return root;
  };
}

/**
 * 能持有文件会话的渲染进程窗口。
 *
 * @remarks
 * 文件族没有主动推送，因此这里只需要一个身份标识；沿用 `isDestroyed()` 是为了与
 * SQLite 侧的 `DesktopChangeEventTarget` 结构相容，两边可以传同一个 `WebContents`。
 */
export interface DesktopFileEventTarget {
  /** 窗口是否已被销毁。 */
  isDestroyed(): boolean;
}

/** {@link createDesktopFileBridge} 的入参。 */
export interface DesktopFileBridgeOptions {
  /** 解析文件存储根，通常来自 {@link createStorageRootResolver}。 */
  readonly resolveStorageRoot: () => string;
}

/** 绑定了窗口归属的桌面文件 host。 */
export interface DesktopFileBridge {
  /**
   * 代表某个窗口处理一条文件请求。
   *
   * @remarks
   * 与 host 的 `handle` 一样**永不 reject**：失败以 `kind: 'error'` 的应答返回。
   *
   * @param target - 发起请求的窗口，`file.open` 成功后即成为该会话的归属者
   * @param request - 未经校验的请求负载
   * @returns 协议应答
   */
  handle(target: DesktopFileEventTarget, request: unknown): Promise<DesktopHostFileResponse>;
  /**
   * 关闭某个窗口名下尚未关闭的全部会话。
   *
   * @remarks
   * 会话一关，host 就会中止它名下未提交的写入（删掉临时文件）并释放它持有的全部锁。
   * 少了这一步，窗口崩溃会在磁盘上留下临时文件，并让别的窗口永远等在一把没人放的锁上。
   *
   * @param target - 已销毁（或即将销毁）的窗口
   * @returns 本次关掉的会话数；正常 `file.close` 过的窗口是 0
   */
  releaseTarget(target: DesktopFileEventTarget): number;
  /** 当前打开的会话数，用于诊断与关停检查。 */
  readonly openSessionCount: number;
  /**
   * 启动清扫的完成信号。
   *
   * @remarks
   * 清扫在后台跑，只挡 `file.writeBegin`（唯一会在盘上建临时文件的请求）：本轮的临时文件
   * 若在清扫途中出现在它还没走到的目录里，会被当成遗留删掉，随后的提交以 `file_not_found` 失败。
   * 其余请求不等它。暴露出来是为了让测试与关停检查有个确定的等待点。
   * 失败不会 reject —— 见 {@link createDesktopFileBridge}。
   */
  readonly whenSwept: Promise<void>;
  /**
   * 关闭全部会话，应用退出前调用。
   *
   * @remarks
   * 必须等它落地：清理是异步的，不等就等于没清 —— 进程先一步退了。
   */
  closeAll(): Promise<void>;
}

/**
 * 清掉上一轮进程留下的临时文件。
 *
 * @remarks
 * `closeAll` 只覆盖体面退出。进程被 SIGKILL、掉电、或渲染进程连主进程一起拖崩时，
 * 没有任何收尾代码跑得到，临时文件就永久留在磁盘上 —— 一次崩溃一份，只增不减。
 * 因此回收点放在启动：本轮的 `file.writeBegin` 等清扫结束才放行（见 {@link createDesktopFileBridge}），
 * 清扫期间盘上的临时产物必然是上一轮的遗留。
 *
 * 判据是协议的 `isDesktopHostTemporaryName`（点 + UUID + `.rx-tmp`），不是后缀：
 * 协议允许用户文件名以 `.rx-tmp` 结尾，按后缀删会在重启时删掉一份已经提交成功的文件。
 *
 * 前提是本应用独占这个根。这在 Electron 下成立（根在自己的 userData 下），
 * 万一有第二个实例在同时写，被删掉的临时文件会让它的 commit 以 `file_not_found` 失败 ——
 * 是一个**报出来的**错误，而不是静默的坏数据。
 */
const sweepTemporaryFiles = async (directory: string): Promise<void> => {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await sweepTemporaryFiles(path);
    } else if (isDesktopHostTemporaryName(entry.name)) {
      await rm(path, { force: true });
    }
  }
};

/**
 * 创建主进程侧的桌面文件 host。
 *
 * @param options - 存储根解析
 * @returns 绑定了窗口归属的 host
 */
export function createDesktopFileBridge(options: DesktopFileBridgeOptions): DesktopFileBridge {
  const targets = new Map<string, DesktopFileEventTarget>();
  const host = createElectronFileHost({ resolveStorageRoot: options.resolveStorageRoot });
  // 清扫失败只记一笔：它是一次垃圾回收，不是功能路径。让它把 bridge 的创建带崩，
  // 等于一个没人读的临时文件就能让应用打不开自己的文件。
  const whenSwept = sweepTemporaryFiles(options.resolveStorageRoot()).catch((error: unknown) => {
    console.error('[dev-rx-electron] 清理上一轮残留的临时文件失败：', error);
  });

  return {
    whenSwept,

    handle: async (target, request) => {
      // 会话 id 不是凭证。文件侧尤其危险：一把跨窗口的 `lockRelease` 能放掉别人正持有的独占锁，
      // 而 `file.close` 会把别人未提交的写入连同临时文件一起丢掉。
      const denial = denyForeignSession(targets, request, target);
      if (denial) return denial;

      // 本轮的临时文件等清扫结束才建，清扫看到的临时产物因此全是上一轮的遗留。
      if (readDesktopHostRequestKind(request) === 'file.writeBegin') await whenSwept;
      const response = await host.handle(request);
      if (response.kind === 'file.open') {
        const { sessionId } = response.result;
        // 窗口可能在 host 建会话的这一拍里就销毁了，那次 releaseTarget 扫到的表里还没有这条
        // 记录。登记前补一次判定，会话就不会挂在一个不再有回收时机的窗口名下（见 denyDestroyedTarget）。
        if (target.isDestroyed()) {
          await host.handle({ kind: 'file.close', sessionId });
          return denyDestroyedTarget(sessionId);
        }
        targets.set(sessionId, target);
      }
      // 会话关掉了就销账。id 走 `readSessionId` 而不是断言：close 应答本身不带 id，
      // 只能回头读请求，而请求是 renderer 原文（见 `readSessionId` 的 remarks）。
      if (response.kind === 'file.close') {
        const sessionId = readSessionId(request);
        if (sessionId !== undefined) targets.delete(sessionId);
      }
      return response;
    },

    releaseTarget: target => {
      const owned = [...targets].filter(([, owner]) => owner === target).map(([sessionId]) => sessionId);
      for (const sessionId of owned) {
        targets.delete(sessionId);
        // 调用点是 `webContents` 的 'destroyed' 事件，本身就不接受异步收尾；
        // host 的 handle 永不 reject，因此这里不必也无从 await。
        void host.handle({ kind: 'file.close', sessionId });
      }
      return owned.length;
    },

    get openSessionCount(): number {
      return host.openSessionCount;
    },

    closeAll: async (): Promise<void> => {
      targets.clear();
      await host.closeAll();
    }
  };
}
