/**
 * @fileoverview 远端替身：推来的全部接受并记下，拉取交出给定的日志。本地那一侧全是真的。
 */
import {
  type AiaoRx,
  AiaoRxAdapterRemoteBase,
  type EntityType,
  type IAiaoRxAdapter,
  type IAiaoRxChange,
  type IRepository,
  type QueryCacheEntityMetadata,
  type RemoteChange,
  type RemoteMergeResult,
  type SwitchVersionActions
} from '@aiao/rx';
import { type Observable, of } from 'rxjs';

export const REMOTE = 'recording-remote';

type Row = Record<string, unknown>;

const neverWrites = (): Promise<never> => Promise.reject(new Error('远端只经 mergeChanges 写入'));

/** 推来的全部接受并记下；拉取按 `log` 交出，编号升序 */
export class RecordingRemote extends AiaoRxAdapterRemoteBase implements IAiaoRxAdapter {
  readonly #log: readonly RemoteChange[];
  readonly name = REMOTE;
  readonly pushed: Row[];
  saveMany = neverWrites;
  removeMany = neverWrites;
  mutations = neverWrites;

  constructor(rx: AiaoRx, pushed: Row[], log: readonly RemoteChange[] = []) {
    super(rx);
    this.pushed = pushed;
    this.#log = log;
  }

  connect(): Promise<IAiaoRxAdapter> {
    return Promise.resolve(this);
  }

  disconnect(): Promise<void> {
    return Promise.resolve();
  }

  version(): Promise<string> {
    return Promise.resolve(REMOTE);
  }

  backendId(): Promise<string> {
    return Promise.resolve(REMOTE);
  }

  isTableExisted(): Promise<boolean> {
    return Promise.resolve(true);
  }

  getRepository<T extends EntityType, RT extends IRepository<T> = IRepository<T>>(): RT {
    return { find: () => Promise.resolve([]), count: () => Promise.resolve(0) } as unknown as RT;
  }

  mergeChanges(
    { inserts, updates }: SwitchVersionActions,
    _branchId?: string,
    changes: IAiaoRxChange[] = []
  ): Promise<RemoteMergeResult> {
    for (const { patch } of [...inserts.values(), ...updates.values()]) this.pushed.push({ ...patch });
    return Promise.resolve({
      results: changes.map(({ id }) => ({ localId: id, status: 'applied' as const, remoteId: id }))
    });
  }

  pullChanges(sinceId: number, limit?: number): Promise<RemoteChange[]> {
    return Promise.resolve(structuredClone(this.#after(sinceId).slice(0, limit)));
  }

  getChangeCount(sinceId: number) {
    const rest = this.#after(sinceId);
    return Promise.resolve({ count: rest.length, latestChangeId: rest.at(-1)?.id ?? sinceId });
  }

  fetchMetadata(): Observable<QueryCacheEntityMetadata[]> {
    return of([]);
  }

  findByIds<T>(): Observable<T[]> {
    return of([]);
  }

  override pushBranches(branches: Row[]): Promise<{ synced: number; skipped: string[] }> {
    return Promise.resolve({ synced: branches.length, skipped: [] });
  }

  #after(sinceId: number): RemoteChange[] {
    return this.#log.filter(({ id }) => id > sinceId);
  }
}
