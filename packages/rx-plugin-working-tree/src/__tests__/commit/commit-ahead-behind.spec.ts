/**
 * @fileoverview US-330 AC#3、AC#4：领先落后数与按可达集合算的一致，读到的提交数不随公共历史长度增长。
 */

import { describe, expect, it } from 'vitest';
import {
  countCommitAheadBehind,
  type CommitAncestryLoader,
  type CommitAncestryNode
} from '../../commit/commit-ahead-behind.js';

interface Graph {
  readonly nodes: Map<string, CommitAncestryNode>;
  clock: number;
}

const graphOf = (): Graph => ({ nodes: new Map(), clock: 0 });

const add = (graph: Graph, id: string, parentIds: readonly string[]): string => {
  graph.clock += 1;
  graph.nodes.set(id, { id, parentIds: [...parentIds], createdAt: new Date(graph.clock * 1000) });
  return id;
};

/** 读提交并记下读了几行：AC#4 的口径是「读到的提交行数」，与机器快慢无关。 */
const loaderOf = (graph: Graph): { load: CommitAncestryLoader; reads: () => number } => {
  let reads = 0;
  return {
    load: async ids => {
      const found = ids.flatMap(id => graph.nodes.get(id) ?? []);
      reads += found.length;
      return found;
    },
    reads: () => reads
  };
};

const reachable = (graph: Graph, head: string | null): Set<string> => {
  const seen = new Set<string>();
  const stack = head === null ? [] : [head];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id) || !graph.nodes.has(id)) continue;
    seen.add(id);
    stack.push(...graph.nodes.get(id)!.parentIds);
  }
  return seen;
};

const bruteForce = (graph: Graph, head: string | null, base: string | null) => {
  const fromHead = reachable(graph, head);
  const fromBase = reachable(graph, base);
  return {
    ahead: [...fromHead].filter(id => !fromBase.has(id)).length,
    behind: [...fromBase].filter(id => !fromHead.has(id)).length
  };
};

/** 一条 `length` 个提交的主干，在倒数第 `forkBack` 个提交上分出 `branchLength` 个提交的分支。 */
const forkedHistory = (length: number, forkBack: number, branchLength: number) => {
  const graph = graphOf();
  const main: string[] = [];
  for (let index = 0; index < length - forkBack; index += 1) main.push(add(graph, `m${index}`, main.slice(-1)));
  let branch = main.at(-1)!;
  for (let index = 0; index < branchLength; index += 1) branch = add(graph, `b${index}`, [branch]);
  for (let index = length - forkBack; index < length; index += 1) main.push(add(graph, `m${index}`, main.slice(-1)));
  return { graph, head: branch, base: main.at(-1)! };
};

describe('countCommitAheadBehind（US-330）', () => {
  it('分叉的两条线：领先是分支独有的，落后是基准独有的', async () => {
    const { graph, head, base } = forkedHistory(20, 3, 4);

    await expect(countCommitAheadBehind(loaderOf(graph).load, head, base)).resolves.toEqual({ ahead: 4, behind: 3 });
  });

  it('同一个头、一侧为空历史、头是基准的祖先', async () => {
    const { graph, head, base } = forkedHistory(10, 0, 2);
    const { load } = loaderOf(graph);

    await expect(countCommitAheadBehind(load, head, head)).resolves.toEqual({ ahead: 0, behind: 0 });
    await expect(countCommitAheadBehind(load, null, null)).resolves.toEqual({ ahead: 0, behind: 0 });
    await expect(countCommitAheadBehind(load, head, null)).resolves.toEqual({ ahead: 12, behind: 0 });
    await expect(countCommitAheadBehind(load, base, head)).resolves.toEqual({ ahead: 0, behind: 2 });
  });

  it('合并图：与按可达集合算的结果一致', async () => {
    const graph = graphOf();
    let main = add(graph, 'root', []);
    const heads: string[] = [];
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647);
    for (let step = 0; step < 300; step += 1) {
      const roll = next() % 10;
      if (roll < 5) main = add(graph, `c${step}`, [main]);
      else if (roll < 8) heads.push(add(graph, `t${step}`, [heads.length && next() % 2 ? heads.at(-1)! : main]));
      else if (heads.length > 0) main = add(graph, `g${step}`, [main, heads.splice(next() % heads.length, 1)[0]]);
    }
    const candidates = [main, ...heads];
    for (const head of candidates) {
      for (const base of candidates) {
        await expect(countCommitAheadBehind(loaderOf(graph).load, head, base)).resolves.toEqual(
          bruteForce(graph, head, base)
        );
      }
    }
  });

  it('读不回来的父不计数、不往下走', async () => {
    const graph = graphOf();
    const root = add(graph, 'root', ['gone']);
    const head = add(graph, 'head', [root]);

    await expect(countCommitAheadBehind(loaderOf(graph).load, head, null)).resolves.toEqual({ ahead: 2, behind: 0 });
  });

  // 口径：分叉点之上各有 4 / 3 个提交，公共历史从 100 涨到 1000 个提交，读到的提交行数不变
  it('读到的提交数不随公共历史长度增长（AC#4）', async () => {
    const short = forkedHistory(100, 3, 4);
    const long = forkedHistory(1000, 3, 4);
    const shortLoader = loaderOf(short.graph);
    const longLoader = loaderOf(long.graph);

    await countCommitAheadBehind(shortLoader.load, short.head, short.base);
    await countCommitAheadBehind(longLoader.load, long.head, long.base);

    expect(longLoader.reads()).toBe(shortLoader.reads());
    expect(shortLoader.reads()).toBeLessThan(20);
  });
});
