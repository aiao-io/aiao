/**
 * @fileoverview 重放次序的随机对照：旧排法写得成的，现在写成同样的结果；旧排法拒绝的，要么写对，要么拒绝而且一行没动。
 *
 * 种子固定，每次跑的都是同样的几千批。模型见 `replay-random-model.ts`，旧排法见 `replay-original-order.ts`。
 */
import { OnUpdateAction, orderUniqueWrites } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { writeInOriginalOrder } from './replay-original-order.js';
import { ModelWorld, Random, type ModelBatch, type ModelTable, type ModelTarget } from './replay-random-model.js';
import { WORLDS } from './replay-random-worlds.js';

/** 照现在的排法把一批写进去，与两个适配器的做法相同：要经临时值的套保存点 */
const writeInCurrentOrder = async (
  target: ModelTarget,
  { removals, steps, includesCascades }: ModelBatch,
  world: ModelWorld
): Promise<void> => {
  const plan = await orderUniqueWrites(removals, steps, target.read, () => world.schema());
  const write = async (): Promise<void> => {
    const rebuilds = plan.lifted.map(({ metadata, constraint }) => target.lift(metadata, [constraint.name]));
    if ('write' in plan) {
      await plan.write({
        read: target.read,
        includesCascades,
        write: async step => target.write(step),
        patch: async patch => target.patch(patch),
        remove: async ({ metadata }, ids) => target.remove(metadata, ids)
      });
    } else {
      for (const step of plan.order) {
        if ('write' in step) target.write(step.write);
        else target.remove(step.removal.metadata, step.ids);
      }
    }
    for (const rebuild of rebuilds) rebuild();
  };
  await ('write' in plan ? target.savepoint(write) : write());
};

const hasRestrict = ({ metadata }: ModelTable): boolean =>
  metadata.foreignKeys.some(({ onUpdate }) => onUpdate === OnUpdateAction.RESTRICT);

const BATCHES = Number(process.env['REPLAY_BATCHES'] ?? 150);
const SEED = Number(process.env['REPLAY_SEED'] ?? 20261226);

describe('重放次序的随机对照', () => {
  describe.each(WORLDS)('$title', ({ tables, removes = false }) => {
    // 没有 RESTRICT 的，推不推迟都一样
    const defers = tables.some(hasRestrict) ? [true, false] : [true];
    it.each(
      defers.flatMap(defersRestrict => [
        { logsCascades: true, defersRestrict },
        { logsCascades: false, defersRestrict }
      ])
    )('级联改动记进日志：$logsCascades；RESTRICT 推迟：$defersRestrict', async ({ logsCascades, defersRestrict }) => {
      const world = new ModelWorld(tables);
      const random = new Random(SEED);
      const tally = { same: 0, written: 0, refused: 0 };
      const faults: string[] = [];
      for (let index = 0; index < BATCHES; index++) {
        const { initial, batch, wanted } = world.play(random, { logsCascades, edits: 2 + random.below(6), removes });
        const start = world.describe(initial);
        const original = await world.replay(initial, defersRestrict, async target =>
          writeInOriginalOrder(target, batch, world.schema())
        );
        const current = await world.replay(initial, defersRestrict, target =>
          writeInCurrentOrder(target, batch, world)
        );
        const report = (fault: string): number =>
          faults.push(
            [`第 ${index} 批：${fault}`, '起始', start, '要写', world.describeBatch(batch), '应得', wanted]
              .concat(
                '旧排法',
                String(original.failure ?? original.state),
                '现在',
                String(current.failure ?? current.state)
              )
              .join('\n')
          );
        if (current.failure && current.state !== start) report('拒绝了，却留下了改动');
        else if (!original.failure && current.failure) report('以前写得成，现在被拒绝');
        else if (!original.failure && current.state !== original.state) report('与旧排法写成的不同');
        else if (original.failure && !current.failure && current.state !== wanted) report('以前拒绝，现在写错');
        else if (!original.failure) tally.same++;
        else if (current.failure) tally.refused++;
        else tally.written++;
      }
      if (process.env['REPLAY_REPORT']) console.log(JSON.stringify(tally));
      expect(faults.slice(0, 3), `${faults.length} 批不对`).toEqual([]);
    });
  });
});
