/**
 * @fileoverview {@link BenchmarkWorkload} 的 AiaoRx 实现，读写路径与仓库根 `benchmarks/src/scenarios/` 相同：
 * 单条 `save()`、批量 `entityManager.saveMany()`、查询 `repository.findAll()` 取第一帧。
 *
 * 只 `import type` AiaoRx；运行时模块由调用方传入（支付宝构建要求 AiaoRx 栈只经动态 `import()` 可达）。
 */

import type { AiaoRx } from '@aiao/rx';
import { firstValue } from '../first-value';
import type { BenchmarkWorkload } from './scenarios';

type AiaoRxModule = typeof import('@aiao/rx');

/** 一组 where 规则；字段名与运算符同 `benchmarks/`。 */
type Rule =
  { field: 'title'; operator: 'contains'; value: string } | { field: 'completed'; operator: '='; value: boolean };

/**
 * 定义性能测试专用的 Todo 实体，表 `miniprogram$benchmark_todo`，与演示 Todo 分开。
 *
 * @param rx - 动态加载的 `@aiao/rx`
 */
export function defineBenchmarkEntities(rx: AiaoRxModule) {
  class BenchmarkTodoModel extends rx.EntityBase {
    title!: string;
    completed!: boolean;
  }

  const BenchmarkTodo = rx.Entity({
    name: 'MiniProgramBenchmarkTodo',
    tableName: 'benchmark_todo',
    namespace: 'miniprogram',
    log: false,
    properties: [
      { name: 'title', type: rx.PropertyType.string, required: true },
      { name: 'completed', type: rx.PropertyType.boolean, default: false }
    ]
  })(BenchmarkTodoModel);

  return { BenchmarkTodo };
}

type BenchmarkEntities = ReturnType<typeof defineBenchmarkEntities>;

type BenchmarkTodo = InstanceType<BenchmarkEntities['BenchmarkTodo']>;

/** 在一个已连接的 AiaoRx 实例上执行性能测试的数据操作。 */
export class AiaoRxBenchmarkWorkload implements BenchmarkWorkload {
  private readonly rx: AiaoRx;
  private readonly entities: BenchmarkEntities;

  /**
   * @param rx - 已连接、实体里含 `BenchmarkTodo` 的 AiaoRx 实例
   * @param entities - {@link defineBenchmarkEntities} 的返回值
   */
  constructor(rx: AiaoRx, entities: BenchmarkEntities) {
    this.rx = rx;
    this.entities = entities;
  }

  async insertOne(title: string): Promise<void> {
    await this.create(title, false).save();
  }

  async insertMany(count: number, prefix: string): Promise<void> {
    const todos = Array.from({ length: count }, (_, i) => this.create(`${prefix}-${i}`, i % 3 === 0));
    await this.rx.entityManager.saveMany(todos);
  }

  async countAll(): Promise<number> {
    return (await this.find([])).length;
  }

  async countCompleted(completed: boolean): Promise<number> {
    return (await this.find([{ field: 'completed', operator: '=', value: completed }])).length;
  }

  async countTitleContains(term: string): Promise<number> {
    return (await this.find([{ field: 'title', operator: 'contains', value: term }])).length;
  }

  async clear(): Promise<void> {
    const todos = await this.find([]);
    if (todos.length > 0) await this.rx.entityManager.removeMany(todos);
  }

  private create(title: string, completed: boolean) {
    const todo = new this.entities.BenchmarkTodo();
    todo.title = title;
    todo.completed = completed;
    return todo;
  }

  private find(rules: Rule[]): Promise<BenchmarkTodo[]> {
    const repository = this.rx.entityManager.getRepository(this.entities.BenchmarkTodo);
    return firstValue(repository.findAll({ where: { combinator: 'and', rules } }));
  }
}
