/**
 * US-334 扩展用例的夹具：一个测试应用（分支登记与所有者、前任所有者、必需线程、通知与审计日志）在内存库里的状态与存储，
 * 以及记下钩子调用的扩展。只用标准库：`extension-handler.spec.ts` 也在 Edge Runtime 里跑。
 */
import type { TeamJsonObject } from '../commit-protocol.js';
import { teamExtensionError, type TeamHookReads, type TeamServerExtension } from '../server/extension.js';
import type { TeamAppMode } from '../server/pull-store.js';
import type { MemoryTeamDatabase, MemoryTeamExtension, TeamLockEvent } from '../testing/memory-team-database.js';

/** 一条分支的登记：所有者与前任所有者。 */
export interface DeskBranch {
  owner: string;
  pastOwners: string[];
}

/** 测试应用的状态。 */
export interface DeskState {
  branches: Record<string, DeskBranch>;
  /** PR → 未解决的必需线程数 */
  threads: Record<string, number>;
  /** 通知：命令、PR 与收件人 */
  notices: { command: string; pullId: string | null; to: string }[];
  /** 每次 `afterCommand`：命令名与操作 ID */
  log: string[];
  /** 开关：让某个钩子按用例需要出错 */
  flags: string[];
}

/** 测试应用在一个事务里的存储。 */
export class DeskTx {
  readonly #draft: DeskState;
  readonly mode: TeamAppMode;
  readonly reads: TeamHookReads;

  constructor(draft: DeskState, reads: TeamHookReads, mode: TeamAppMode) {
    this.#draft = draft;
    this.reads = reads;
    this.mode = mode;
  }

  branch(ref: string): DeskBranch | null {
    return this.#draft.branches[ref] ?? null;
  }

  register(ref: string, owner: string): void {
    this.#draft.branches[ref] = { owner, pastOwners: [] };
  }

  /** 把分支转给别人：原所有者成为前任。 */
  transfer(ref: string, owner: string): void {
    const branch = this.#draft.branches[ref];
    this.#draft.branches[ref] = { owner, pastOwners: [...branch.pastOwners, branch.owner] };
  }

  threads(pullId: string): number {
    return this.#draft.threads[pullId] ?? 0;
  }

  setThreads(pullId: string, count: number): void {
    this.#draft.threads[pullId] = count;
  }

  notify(command: string, pullId: string | null, to: string): void {
    this.#draft.notices.push({ command, pullId, to });
  }

  log(entry: string): void {
    this.#draft.log.push(entry);
  }

  flagged(flag: string): boolean {
    return this.#draft.flags.includes(flag);
  }
}

/** 内存库里的测试应用。 */
export const deskMemory: MemoryTeamExtension<DeskTx, DeskState> = {
  state: { branches: {}, threads: {}, notices: [], log: [], flags: [] },
  attach: (draft, reads, mode) => new DeskTx(draft, reads, mode)
};

/** 在库外改测试应用的状态（模拟应用自己的命令）。 */
export function setDesk(database: MemoryTeamDatabase<DeskTx, DeskState>, change: (state: DeskState) => void): void {
  change(database.state.extension);
}

/** 记下的一次钩子调用：钩子名、调用时这个事务已拿到的锁、参数。 */
export interface HookCall {
  readonly hook: string;
  readonly locks: readonly TeamLockEvent[];
  readonly args: readonly unknown[];
}

/**
 * 测试应用的规则：分支只有所有者能推送（主干除外），第一次推送登记所有者；建 PR 要带 `meta.ticket`；掌舵人是分支的所有者；
 * 前任所有者回避；未解决的必需线程阻塞合并；重放上传要仍是所有者；每条写命令记一条日志、给 PR 的作者发通知。
 */
export function deskRules(): TeamServerExtension<DeskTx> {
  return {
    beforeUpload: async ({ app, userId, command, trunk }) => {
      if (command.ref === trunk) return;
      const branch = app.branch(command.ref);
      if (branch !== null && branch.owner !== userId)
        throw teamExtensionError('forbidden', 'ext:not_branch_owner', '只有分支的所有者能推送', {
          ref: command.ref,
          owner: branch.owner
        });
    },
    beforeOpenPull: async (_context, opening) => {
      if (opening.kind === 'create' && typeof opening.meta?.['ticket'] !== 'string')
        throw teamExtensionError('invalid', 'ext:ticket_required', '建 PR 要带登记号');
    },
    pullSteward: async ({ app }, pull) => app.branch(pull.sourceRef)?.owner ?? pull.authorId,
    excludedReviewers: async ({ app }, pull) => app.branch(pull.sourceRef)?.pastOwners ?? [],
    mergeBlockers: async ({ app }, pull) => {
      const count = app.threads(pull.pullId);
      return count > 0 ? [{ reason: 'ext:required_threads', details: { count } }] : [];
    },
    beforeReplay: async ({ app, userId }, replay) => {
      if (replay.command !== 'upload') return;
      const branch = app.branch(replay.input.ref);
      if (branch !== null && branch.owner !== userId)
        throw teamExtensionError('forbidden', 'ext:not_branch_owner', '分支已经转给别人', { ref: replay.input.ref });
    },
    afterCommand: async ({ app, userId, operationId }, event) => {
      app.log(`${event.command}:${operationId}`);
      if (event.command === 'upload') {
        if (app.branch(event.input.ref) === null && event.previous === null) app.register(event.input.ref, userId);
        if (app.flagged('quota')) throw teamExtensionError('limit', 'ext:quota', '超过配额', { used: 1, quota: 0 });
        const output: TeamJsonObject = { owner: app.branch(event.input.ref)?.owner ?? null, fresh: event.fresh.length };
        return { output };
      }
      if (event.command !== 'create') return undefined;
      app.notify('create', event.result.pullId, event.result.authorId);
      const output: TeamJsonObject = { ticket: event.input.meta?.['ticket'] ?? null };
      return { output, announce: { kinds: ['notices'], ids: ['n'] } };
    }
  };
}

/** 包一层：每次调用钩子都记下来（连同这个事务此刻拿到的锁），再交给原来的钩子。 */
export function spied<X>(
  extension: TeamServerExtension<X>,
  database: { readonly lockLog: readonly (readonly TeamLockEvent[])[] },
  calls: HookCall[]
): TeamServerExtension<X> {
  const record = (hook: string, args: readonly unknown[]) =>
    calls.push({ hook, locks: [...(database.lockLog.at(-1) ?? [])], args });
  const wrap =
    <A extends unknown[], R>(hook: string, run: ((...args: A) => R) | undefined) =>
    (...args: A): R => {
      record(hook, args);
      if (run === undefined) throw new Error(`no ${hook}`);
      return run(...args);
    };
  const entries = Object.entries(extension).map(([hook, run]) => [
    hook,
    wrap(hook, run as (...args: unknown[]) => unknown)
  ]);
  return Object.fromEntries(entries) as TeamServerExtension<X>;
}
