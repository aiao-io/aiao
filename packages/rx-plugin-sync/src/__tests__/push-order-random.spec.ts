/**
 * @fileoverview 随便改几步再推：远端一行不丢、一条不拒，两边一致；排得出先后的都推得完。
 *
 * @remarks
 * 种子固定，远端只在内存里（`fixtures/push-order-model.ts`）。
 *
 * 会停下的种子逐个登记在 `STOPPED`：让出唯一值的、用上它的，连同它们之间的牵连全在一个事务里，怎么切都排不开，
 * 见 `website/docs/collaboration/sync.md` 的「推送顺序」。多出来的是次序变差了；少了的把登记删掉。
 */
import { describe, expect, it } from 'vitest';
import { createModelCase, MODEL_SCHEMAS, type ModelCase, pushModelCase } from './fixtures/push-order-model.js';

type SchemaName = keyof typeof MODEL_SCHEMAS;

/** 后三个是另外挑的：调次序的途中，它们都有过一版比「照写的先后推」还差 */
const SEEDS = [...Array.from({ length: 600 }, (_, index) => index + 1), 12838, 14149, 16353];
const BATCHES = [1, 2, 1000];

const STOPPED: Partial<Record<SchemaName, readonly number[]>> = {
  还有下级就不许删: [12838],
  删上级时置空: [351],
  两列各自唯一与两个上级: [109]
};

const idsOf = (lines: readonly string[]): string[] => lines.map(line => line.split(' ')[0]);

/** 推一次，交回停下没有；停下的，本机还留着的行远端一行不少 */
const isStopped = (modelCase: ModelCase, batchSize: number, label: string): boolean => {
  const { refused, stopped, server } = pushModelCase(modelCase, batchSize);
  const local = modelCase.local.outline();
  expect(refused, label).toEqual([]);
  if (stopped === undefined) {
    expect(server.outline(), label).toEqual(local);
    return false;
  }
  const kept = new Set(idsOf(local));
  const before = idsOf(modelCase.server.outline()).filter(id => kept.has(id));
  expect(idsOf(server.outline()), `${label}：${stopped}`).toEqual(expect.arrayContaining(before));
  return true;
};

/** 停下的种子 */
const stoppedSeeds = (schema: SchemaName, togetherChance: number): number[] =>
  SEEDS.filter(seed => {
    const modelCase = createModelCase(MODEL_SCHEMAS[schema], seed, togetherChance);
    return BATCHES.map(batchSize => isStopped(modelCase, batchSize, `种子 ${seed}、一批 ${batchSize} 条`)).includes(
      true
    );
  });

describe.each(Object.keys(MODEL_SCHEMAS) as SchemaName[])('%s', schema => {
  it('每一步各是一个事务：都推得完', () => {
    expect(stoppedSeeds(schema, 0)).toEqual([]);
  });

  it('有的几步写在一个事务里：只有登记过的种子会停下', () => {
    expect(stoppedSeeds(schema, 0.5)).toEqual(STOPPED[schema] ?? []);
  });
});
