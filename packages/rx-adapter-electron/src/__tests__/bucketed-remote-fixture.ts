/**
 * @fileoverview 按区同步的远端：表上有 `rx_bucket`，按区拉取走参考 SQL。
 */
import type { AiaoRx, RemoteChange } from '@aiao/rx';
import { type ReferenceServer, type Row, ServerRemote } from './reference-server-fixture.js';

/** 分区列；整张表只有一个区，看不看得到不是这里要测的 */
export const BUCKET_COLUMN = "rx_bucket text GENERATED ALWAYS AS ('public') STORED";

/** 按区拉取：日志不带正文，行从业务表现读 */
export class BucketedRemote extends ServerRemote {
  readonly #server: ReferenceServer;

  constructor(rx: AiaoRx, server: ReferenceServer) {
    super(rx, server);
    this.#server = server;
  }

  async getCallerBuckets(): Promise<string[]> {
    const [{ buckets }] = await this.#server.call<{ buckets: string[] }>('rx_caller_buckets() AS buckets');
    return buckets;
  }

  async getEntitySyncInfo(namespace: string, entity: string): Promise<{ bucketed: boolean }> {
    const [{ info }] = await this.#server.call<{ info: { bucketed: boolean } }>('rx_entity_sync_info($1, $2) AS info', [
      namespace,
      entity
    ]);
    return info;
  }

  async getBucketSnapshotPoint(namespace: string, entity: string, bucket: string, branchIds?: readonly string[]) {
    const params = [namespace, entity, bucket, branchIds ?? null];
    const [{ point }] = await this.#server.call<{ point: number }>(
      'rx_bucket_snapshot_point($1, $2, $3, $4) AS point',
      params
    );
    return point;
  }

  async getBucketChangeCount(namespace: string, entity: string, bucket: string, afterId: number): Promise<number> {
    return (await this.pullBucketChanges(afterId, 1000, namespace, entity, bucket)).length;
  }

  async pullBucketSnapshot(
    namespace: string,
    entity: string,
    bucket: string,
    _filter: unknown,
    afterId: string | null,
    limit: number
  ): Promise<Row[]> {
    const params = [namespace, entity, bucket, afterId, limit];
    const [{ page }] = await this.#server.call<{ page: Row[] }>(
      'rx_pull_bucket_snapshot($1, $2, $3, NULL, $4, $5) AS page',
      params
    );
    return page;
  }

  pullBucketChanges(
    sinceId: number,
    limit: number,
    namespace: string,
    entity: string,
    bucket: string,
    _filter?: unknown,
    branchId?: string
  ): Promise<RemoteChange[]> {
    const params = [sinceId, limit, namespace, entity, bucket, branchId ?? null];
    return this.#server.call('rx_pull_bucket_changes($1, $2, $3, $4, $5, $6)', params);
  }
}
