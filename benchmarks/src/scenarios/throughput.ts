import type { AiaoRx } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { firstValueFrom } from 'rxjs';
import { getExpectation } from '../analysis/benchmark-rating';
import type { BenchmarkResult, ScenarioRunOptions } from '../constants';
import { calculateThroughput, measurePerformance, measureWithSamples } from '../utils/performance';
import { generateTodos } from '../utils/todo-factory';

/**
 * 吞吐量测试场景
 * 测试不同批量大小下的写入与读取吞吐量
 */

const SINGLE_WRITE_COUNT = 500; // 单条写入采样次数
const BATCH_OPERATION_COUNT = 10_000; // 批量写入的总操作数（用于计算吞吐量）
const BATCH_SIZES = [100, 1000, 2000, 5000]; // 批量大小列表
const READ_THROUGHPUT_ITERATIONS = 100; // 查询吞吐量迭代次数
const READ_PREP_SIZE = 1_000; // 读取测试预置数据量

const ALL_TODOS_QUERY = { where: { combinator: 'and' as const, rules: [] } };

/**
 * 清空 Todo 表中的所有记录
 */
async function clearAllTodos(rx: AiaoRx): Promise<void> {
  const all = await firstValueFrom(Todo.findAll(ALL_TODOS_QUERY));
  if (all.length > 0) {
    await rx.entityManager.removeMany(all);
  }
}

/**
 * 运行吞吐量测试
 * @param rx - AiaoRx 实例
 * @param options - 结果回调与翻译函数
 * @returns 基准测试结果数组
 */
export async function runThroughputTests(rx: AiaoRx, options: ScenarioRunOptions): Promise<BenchmarkResult[]> {
  const { t } = options;
  const results: BenchmarkResult[] = [];
  const push = (result: BenchmarkResult) => {
    results.push(result);
    options.onResult?.(result);
  };

  // Test 1: Single write throughput
  const { performance: singleWritePerf } = await measureWithSamples(
    t('scenario.throughput.singleWriteMeasure'),
    async () => {
      const todo = new Todo();
      todo.title = `single-write-${Date.now()}`;
      await rx.entityManager.save(todo);
    },
    SINGLE_WRITE_COUNT,
    { collectResults: false }
  );

  const singleWriteThroughput = calculateThroughput(SINGLE_WRITE_COUNT, singleWritePerf.totalDuration);
  const singleExpectation = getExpectation('single-write-throughput');

  push({
    name: t('scenario.throughput.singleWrite', { count: SINGLE_WRITE_COUNT }),
    duration: singleWritePerf.totalDuration,
    memory: singleWritePerf.memoryGrowth > 0 ? singleWritePerf.memoryGrowth : undefined,
    extra: t('scenario.throughput.singleWriteExtra', {
      ops: singleWriteThroughput.toFixed(0),
      avg: singleWritePerf.avgDuration.toFixed(2),
      min: singleWritePerf.percentiles.min.toFixed(2),
      max: singleWritePerf.percentiles.max.toFixed(2)
    }),
    expectation: t('scenario.expectation.geOps', { value: String(singleExpectation.excellent) }),
    testId: 'single-write-throughput',
    rawValue: singleWriteThroughput
  });

  await clearAllTodos(rx);

  // Test 2-N: Batch write throughput with different batch sizes
  for (const batchSize of BATCH_SIZES) {
    const totalBatches = Math.ceil(BATCH_OPERATION_COUNT / batchSize);
    const { performance: batchWritePerf } = await measureWithSamples(
      t('scenario.throughput.batchWriteMeasure', { batchSize }),
      async () => {
        const todos = generateTodos(batchSize, `batch-${batchSize}-${Date.now()}`);
        await rx.entityManager.saveMany(todos);
      },
      totalBatches,
      { collectResults: false }
    );

    const batchThroughput = calculateThroughput(BATCH_OPERATION_COUNT, batchWritePerf.totalDuration);
    const batchExpectation = getExpectation(`batch-write-${batchSize}-throughput`);

    // Calculate improvement over single write
    const improvement = (batchThroughput / singleWriteThroughput).toFixed(1);

    push({
      name: t('scenario.throughput.batchWrite', { batchSize, count: BATCH_OPERATION_COUNT }),
      duration: batchWritePerf.totalDuration,
      memory: batchWritePerf.memoryGrowth > 0 ? batchWritePerf.memoryGrowth : undefined,
      extra: t('scenario.throughput.batchWriteExtra', {
        ops: batchThroughput.toFixed(0),
        speedup: improvement,
        avg: batchWritePerf.avgDuration.toFixed(2),
        min: batchWritePerf.percentiles.min.toFixed(2),
        max: batchWritePerf.percentiles.max.toFixed(2)
      }),
      expectation: t('scenario.expectation.geOps', { value: String(batchExpectation.excellent) }),
      testId: `batch-write-${batchSize}-throughput`,
      rawValue: batchThroughput
    });

    await clearAllTodos(rx);
  }

  // Test 5: Read throughput
  // Prepare data
  const readTestTodos = generateTodos(READ_PREP_SIZE, 'read-test');
  await rx.entityManager.saveMany(readTestTodos);

  const { benchmark: readBench } = await measurePerformance(t('scenario.throughput.readMeasure'), async () => {
    for (let i = 0; i < READ_THROUGHPUT_ITERATIONS; i++) {
      await firstValueFrom(Todo.findAll(ALL_TODOS_QUERY));
    }
  });

  const readThroughput = calculateThroughput(READ_THROUGHPUT_ITERATIONS, readBench.duration);

  const readExpectation = getExpectation('read-throughput');

  push({
    name: t('scenario.throughput.read', { count: READ_THROUGHPUT_ITERATIONS }),
    duration: readBench.duration,
    memory: readBench.memory,
    extra: `${readThroughput.toFixed(0)} ops/sec`,
    expectation: t('scenario.expectation.geOps', { value: String(readExpectation.excellent) }),
    testId: 'read-throughput',
    rawValue: readThroughput
  });

  return results;
}
