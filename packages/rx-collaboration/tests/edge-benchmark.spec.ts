import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 纯 JS 的 Node 脚本，没有类型声明
import { productionRun } from '../scripts/edge-resource-benchmark.mjs';

/**
 * `benchmark-edge` 在线上限额下跑的那一段（ADMIN-US-270 AC#7：各档都返回 200）。报告没有人逐份看，函数被 CPU 或内存限额杀掉时
 * 只有这条命令自己失败才看得出来。
 */
interface Sent {
  readonly sample: { readonly label: string; readonly status: number; readonly cpuMs: number };
  readonly result: Readonly<Record<string, string>>;
}
interface Channel {
  send(label: string): Promise<Sent>;
}
const run = productionRun as (measure: Channel, state: object) => Promise<{ hundred: Sent['sample'] }>;

const asset = { entity: 'Asset', fields: { name: '资产', purchasePrice: 1000 } };
const shared = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`a${index}`, asset]));

/** 跑一遍，`failing` 那个请求被限额杀掉，其余返回 200；交回发出的各个请求的标签与报错（没有报错为 null）。 */
async function measured(failing?: string) {
  const labels: string[] = [];
  const send = async (label: string): Promise<Sent> => {
    labels.push(label);
    if (label === failing) return { sample: { label, status: 546, cpuMs: 2000 }, result: { error: 'WORKER_LIMIT' } };
    return { sample: { label, status: 200, cpuMs: 1 }, result: { candidateId: randomUUID(), head: randomUUID() } };
  };
  const state = { head: randomUUID(), shared, historyHead: randomUUID(), historyContent: shared };
  const error = await run({ send }, state).then(
    () => null,
    (reason: Error) => reason.message
  );
  return { labels, error };
}

describe('Edge 资源基准在线上限额下的测量', () => {
  it('哪个请求没返回 200 都报错，写明是哪一个', async () => {
    const { labels, error } = await measured();
    expect(error).toBeNull();
    expect(labels).toEqual(
      expect.arrayContaining(['task(baseline)', 'merge(10000)', 'upload(100 commits)', 'merge_branch(10000)'])
    );

    const outcomes = await Promise.all(labels.map(async label => [label, (await measured(label)).error]));
    expect(outcomes).toEqual(labels.map(label => [label, `${label} failed: {"error":"WORKER_LIMIT"}`]));
  });
});
