/**
 * 普通命令耗时的判法（ADMIN-US-217 AC#6）：在假的时钟上放一台机器，命令照给定的耗时跑，磁盘照给定的时刻停住。
 * 两条性质都要守住：代码真变慢时每一次都判超出，机器自己停一下时不判超出。
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { stats } from './lib/clients.mjs';
import {
  commandRule,
  judgedGroup,
  measureCommand,
  slowedByDisk,
  stalledDuring,
  watchCommits
} from './retention-staging.mjs';

/** 固定种子的伪随机数：同一个种子每次得到同一串，失败时能照种子重放。 */
function random(seed) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

/**
 * 假的机器：时钟只随命令与停顿前进。空提交与命令一起卡住，命令先返回，空提交要等 `settled()` 才记下，与真的 `watchCommits` 一样。
 * @param {(index: number, at: number) => number} cost 第几条命令在这台机器上自己要用的毫秒数
 * @param {{ stalls?: [number, number][], stallWal?: number }} [disk] 磁盘停住的各段时间（开始、毫秒数）；`stallWal` 是停住期间库里写下的
 *   WAL 字节数
 */
function machine(cost, { stalls = [], stallWal = 200 } = {}) {
  let now = 0;
  let count = 0;
  let watching = false;
  let inFlight = [];
  const probes = [];
  const pauses = [];
  return {
    probes,
    pauses,
    watched: () => watching,
    run: async () => {
      const at = now;
      const done = at + cost(count++, at);
      // 提交要等磁盘：命令算完时磁盘正停着，就等到它恢复
      const stall = stalls.find(([start, ms]) => done >= start && done < start + ms);
      const end = stall ? stall[0] + stall[1] : done;
      now = end;
      // 旁边的空提交同样卡在这一段上，从命令算完、磁盘停住的那一刻算起
      if (watching && stall)
        inFlight.push({ at: Math.max(at, stall[0]), ms: end - Math.max(at, stall[0]), wal: stallWal });
      return { at, ms: end - at, server: end - at };
    },
    options: {
      pause: async ms => {
        pauses.push(ms);
        now += ms;
      },
      watchDisk: () => {
        watching = true;
        const settled = async () => {
          probes.push(...inFlight);
          inFlight = [];
        };
        return { probes, settled, stop: async () => (watching = false) };
      }
    }
  };
}
/** 平时的命令：7～13 毫秒，与 runner 上的中位数相当。 */
const ordinary = seed => {
  const next = random(seed);
  return () => 7 + next() * 6;
};
const within = result => result.server.p95 <= commandRule.budgetMs;
const seeds = Array.from({ length: 200 }, (_, index) => index + 1);

it('第一组在预算内就照它判，不多量，也不看磁盘', async () => {
  const quiet = machine(ordinary(1));
  const result = await measureCommand(quiet.run, quiet.options);
  assert.equal(within(result), true);
  assert.equal(result.server.count, commandRule.rounds);
  assert.deepEqual(Object.keys(result), ['server', 'endToEnd']);
  assert.equal(quiet.watched(), false);
});

it('机器一次停一两秒，这段里的命令全慢下来，不判超出；每一组的数字都留着', async () => {
  // CPU 被抢走一会儿：空提交照旧很快，磁盘帮不上忙，靠多量几组
  for (const seed of seeds) {
    const fast = ordinary(seed);
    const start = 100 + (seed % 5) * 100;
    const paused = machine((_, at) => (at >= start && at < start + 1500 ? 120 : fast()));
    const result = await measureCommand(paused.run, paused.options);
    assert.equal(within(result), true, `种子 ${seed}`);
    assert.equal(result.groups.length, commandRule.groups);
    assert.deepEqual(paused.pauses, Array(commandRule.groups - 1).fill(commandRule.pauseMs), '每组之前歇一会儿');
    assert.ok(result.groups[0].server.p95 > commandRule.budgetMs);
    for (const group of result.groups) assert.equal(group.serverMs.length, commandRule.rounds);
  }
});

it('磁盘时不时停住的机器上，正常的代码不判超出，停住的命令另记', async () => {
  for (const seed of seeds) {
    const next = random(seed);
    // 每秒停一段 0.4～0.6 秒，段里每次落盘等 60～180 毫秒：比量到过的最差的 runner 还密
    const stalls = [];
    for (let burst = 0; burst < 90_000; burst += 1000)
      for (let at = burst + next() * 400, end = at + 400 + next() * 200; at < end;) {
        const ms = 60 + next() * 120;
        stalls.push([at, ms]);
        at += ms;
      }
    const flaky = machine(ordinary(seed), { stalls });
    const result = await measureCommand(flaky.run, flaky.options);
    assert.equal(within(result), true, `种子 ${seed}：${result.groups?.map(group => group.server.p95)}`);
    assert.ok(result.groups[0].server.p95 > commandRule.budgetMs, `种子 ${seed}`);
    const setAside = result.groups.flatMap(group => group.setAside);
    assert.ok(setAside.length > 0);
    for (const { serverMs, stalledMs } of setAside) assert.ok(serverMs > commandRule.budgetMs && stalledMs > 0);
    // 不看磁盘就分不开：各组都超出，中位数也超出
    const blind = machine(ordinary(seed), { stalls });
    assert.equal(within(await measureCommand(blind.run, { pause: blind.options.pause })), false, `种子 ${seed}`);
  }
});

for (const [name, slower] of [
  ['每条都慢', () => () => true],
  [
    '两成的命令慢',
    seed => {
      const next = random(seed + 1000);
      return () => next() < 0.2;
    }
  ],
  ['每隔十五条慢一条', () => index => index % 15 === 0]
])
  it(`代码真变慢（${name}）时每一次都判超出，磁盘好坏都一样`, async () => {
    for (const seed of seeds) {
      const fast = ordinary(seed);
      const slow = slower(seed);
      const cost = index => fast() + (slow(index) ? 50 : 0);
      const next = random(seed);
      const stalls = Array.from({ length: 60 }, (_, index) => [index * 700 + next() * 300, 60 + next() * 120]);
      for (const disk of [{}, { stalls }]) {
        const regressed = machine(cost, disk);
        const result = await measureCommand(regressed.run, regressed.options);
        assert.equal(within(result), false, `种子 ${seed}：${result.groups?.map(group => group.server.p95)}`);
      }
    }
  });

it('看不到磁盘时（托管项目）只补量：一次停顿照样不判超出，结果里没有空提交', async () => {
  const fast = ordinary(3);
  const paused = machine((_, at) => (at < 1500 ? 120 : fast()));
  const result = await measureCommand(paused.run, { pause: paused.options.pause });
  assert.equal(within(result), true);
  assert.ok(result.groups.every(group => group.setAside.length === 0 && !('emptyCommits' in group)));
});

it('磁盘是被命令自己写停的，照样算命令慢', async () => {
  const stalls = Array.from({ length: 2000 }, (_, index) => [index * 100, 80]);
  const flooding = machine(ordinary(1), { stalls, stallWal: 8 * 1024 * 1024 });
  const result = await measureCommand(flooding.run, flooding.options);
  assert.equal(within(result), false);
  assert.ok(result.groups.every(group => group.setAside.length === 0));
});

it('一组最多重做这么多条，磁盘一直停着时照超出判，不会一直量下去', async () => {
  const stalls = Array.from({ length: 20_000 }, (_, index) => [index * 100, 100]);
  const dead = machine(ordinary(1), { stalls });
  const result = await measureCommand(dead.run, dead.options);
  assert.equal(within(result), false);
  assert.deepEqual(
    result.groups.slice(1).map(group => group.setAside.length),
    Array.from({ length: commandRule.groups - 1 }, () => commandRule.redo)
  );
});

it('只有扣掉磁盘停住的时间就回到预算内的命令才重做', () => {
  const stall = { at: 100, ms: 90, wal: 300 };
  const redone = (server, { at = 95, probe = stall } = {}) => {
    const command = { at, ms: server + 2, server };
    return slowedByDisk(command, stalledDuring(command, [probe]));
  };
  assert.equal(redone(98), true);
  assert.equal(redone(49), false, '在预算内的照数算');
  assert.equal(redone(160), false, '扣掉停住的时间仍超出');
  assert.equal(redone(98, { at: 400 }), false, '停住的时间对不上');
  assert.equal(redone(98, { probe: { ...stall, wal: 2 * 1024 * 1024 } }), false, '库里正在大量写');
  assert.equal(redone(60, { probe: { at: 100, ms: 20, wal: 300 } }), false, '空提交没有慢到停住的程度');
});

it('几组里按 p95 居中的那一组判', () => {
  const judged = values => judgedGroup(values.map(p95 => ({ server: { p95 } }))).server.p95;
  // GitHub runner 上量到的发评论：前一行的那台偶尔停，后一行的那台停得很勤，光看中位数还是超出
  assert.equal(judged([98.7, 13.3, 13, 38.7, 11.7]), 13.3);
  assert.equal(judged([82.1, 144.8, 49, 87.5, 101.1]), 87.5);
});

/**
 * 录下来的两组标记已读与订阅：命令入口在 Edge Runtime 里，数据库的磁盘限到每秒 40 MB，旁边每隔不到一秒连写五段文件，把磁盘占住约
 * 0.6 秒。`at`、`server` 是每条命令发出的时刻与服务端耗时（毫秒），`stalls` 是同时录下的停住的空提交：时刻、耗时、库里写下的 WAL 字节数。
 */
const recorded = {
  /** 代码正常。 */
  normal: {
    at: [
      1, 10, 18, 27, 35, 43, 51, 60, 116, 367, 616, 625, 633, 643, 652, 660, 677, 768, 778, 787, 797, 807, 816, 826,
      836, 846, 856, 866, 874, 883, 893, 901, 910, 919, 928, 936, 945, 953, 962, 970, 979, 988, 997, 1004, 1012, 1021,
      1029, 1038, 1047, 1055, 1063, 1073, 1081, 1092, 1100, 1109, 1117, 1125, 1134, 1142, 1151, 1163, 1171, 1180, 1191,
      1202, 1214, 1225, 1236, 1245, 1254, 1262, 1273, 1287, 1299, 1308, 1317, 1440, 1561, 1708, 1817, 1827, 1835, 1844,
      1853, 1862, 1871, 1879, 1887, 1895, 1904, 1912, 1919, 1928, 1938, 1947, 1955, 1963, 1972, 1980
    ],
    server: [
      6.1, 5.8, 5.8, 6.3, 6.2, 5.8, 6, 52.8, 122.6, 142.2, 6.2, 5.9, 6.4, 5.9, 5.9, 14.8, 25.8, 7.7, 7.1, 7.2, 7.1, 6.8,
      7, 7, 7.5, 7.7, 6.8, 6.6, 6.2, 6.5, 6.4, 6.1, 6, 6.2, 6.2, 6.4, 6.1, 6, 5.9, 6, 6, 5.8, 5.7, 5.6, 6, 6, 6, 6.3,
      6.1, 5.9, 6.3, 6.1, 6.4, 6.2, 5.8, 6.1, 5.9, 5.8, 6.4, 6, 9.6, 6.5, 6.4, 7.7, 8.2, 7.3, 8, 8.3, 6.1, 6.2, 6, 7.3,
      9.4, 9, 6.2, 5.9, 119.9, 117.6, 143.9, 105.9, 6.4, 6.2, 5.9, 5.9, 5.6, 5.6, 5.8, 5.6, 5.9, 6.1, 5.7, 5.7, 5.9,
      5.9, 5.7, 5.7, 5.8, 6.6, 6.2, 6
    ],
    stalls: [
      [65, 46, 5576],
      [119, 119, 1816],
      [241, 126, 120],
      [373, 138, 1816],
      [513, 102, 120],
      [1324, 112, 2072],
      [1442, 116, 1808],
      [1563, 143, 1816],
      [1709, 105, 2168]
    ]
  },
  /** 每条命令在数据库里多睡 45 毫秒，平时要 52 毫秒左右。 */
  slower: {
    at: [
      0, 234, 359, 509, 615, 670, 725, 780, 835, 890, 946, 1002, 1057, 1113, 1168, 1222, 1277, 1556, 1707, 1815, 1871,
      1927, 1982, 2038, 2094, 2148, 2203, 2257, 2313, 2367, 2422, 2476, 2638, 2759, 2906, 3018, 3073, 3127, 3181, 3237,
      3291, 3346, 3401, 3456, 3513, 3568, 3623, 3677, 3839, 3958, 4106, 4214, 4270, 4325, 4380, 4434, 4489, 4543, 4598,
      4653, 4708, 4766, 4820, 4875, 5038, 5160, 5415, 5471, 5526, 5581, 5635, 5693, 5748, 5804, 5861, 5916, 5974, 6028,
      6083, 6240, 6360, 6507, 6614, 6669, 6724, 6779, 6835, 6889, 6944, 6999, 7054, 7109, 7163, 7218, 7274, 7438, 7706,
      7815, 7870, 7925
    ],
    server: [
      108.2, 121.9, 146.2, 103.5, 52.3, 52, 52.3, 51.8, 51.8, 52.9, 53.4, 53.3, 51.9, 52.6, 51.8, 51.8, 159.3, 147.5,
      104.6, 53.4, 53.1, 52.6, 52.6, 53.4, 52.1, 52.1, 52.5, 53.2, 51.7, 51.9, 51.8, 158.5, 117.7, 144.4, 107.9, 51.8,
      51.7, 51.7, 52.7, 51.6, 52.3, 52.6, 51.9, 54.1, 52, 52, 51.9, 158.7, 115.5, 144.9, 104.6, 51.9, 52, 52.2, 52.1,
      51.8, 51.7, 51.7, 51.8, 51.7, 55.5, 51.9, 52, 159.8, 117.8, 144, 52.6, 51.7, 52, 51.8, 52.3, 52.4, 52.4, 54.1,
      52.3, 54.6, 52.2, 51.9, 153.7, 115, 144.1, 104, 52.2, 52.5, 52.3, 52.1, 51.8, 52.1, 52.4, 51.6, 52.4, 52.1, 51.9,
      53.8, 160.4, 119, 106.3, 51.7, 52.1, 52
    ],
    stalls: [
      [29, 78, 1432],
      [111, 122, 120],
      [239, 116, 1776],
      [361, 144, 1696],
      [511, 100, 1752],
      [1322, 114, 1432],
      [1439, 117, 120],
      [1562, 140, 1752],
      [1710, 102, 1696],
      [2522, 112, 1432],
      [2641, 115, 1720],
      [2761, 143, 1752],
      [2907, 107, 1696],
      [3727, 109, 1432],
      [3841, 114, 1696],
      [3960, 144, 1752],
      [4107, 104, 1720],
      [4922, 112, 1432],
      [5040, 116, 1720],
      [5161, 143, 1752],
      [5306, 108, 120],
      [6131, 105, 1432],
      [6242, 112, 1752],
      [6361, 143, 1696],
      [6507, 103, 1776],
      [7322, 113, 1432],
      [7441, 116, 1776],
      [7560, 145, 120],
      [7711, 101, 1696]
    ]
  }
};
const replay = ({ at, server, stalls }) => ({
  commands: at.map((time, index) => ({ at: time, ms: server[index] + 3, server: server[index] })),
  probes: stalls.map(([time, ms, wal]) => ({ at: time, ms, wal }))
});
const p95 = commands => stats(commands.map(command => command.server)).p95;

it('录下来的样本：磁盘停住时正常的代码只有停住的几条超出，变慢的代码去掉停住的几条还是超出', () => {
  const normal = replay(recorded.normal);
  assert.equal(p95(normal.commands), 117.6);
  const kept = ({ commands, probes }) =>
    commands.filter(command => !slowedByDisk(command, stalledDuring(command, probes)));
  const counted = kept(normal);
  assert.equal(counted.length, 93);
  assert.ok(counted.every(command => command.server <= commandRule.budgetMs));
  assert.ok(p95(kept(replay(recorded.slower))) > commandRule.budgetMs);
});

it('看磁盘的空提交逐次记下耗时与库里新写下的 WAL，停下之后不再发', async () => {
  let written = 0;
  let commits = 0;
  const positionsAt = [];
  const committed = [];
  const db = {
    query: async sql => {
      if (!sql.includes('pg_logical_emit_message')) {
        positionsAt.push(performance.now());
        return { rows: [{ bytes: written }] };
      }
      const from = performance.now();
      commits += 1;
      written += commits === 2 ? 5000 : 100;
      await new Promise(resolve => setTimeout(resolve, 5));
      committed.push({ from, to: performance.now() });
      return { rows: [{}] };
    }
  };
  const disk = watchCommits(db);
  while (disk.probes.length < 3) await disk.settled().then(() => new Promise(resolve => setTimeout(resolve, 1)));
  await disk.stop();
  const sent = commits;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(commits, sent);
  assert.equal(disk.probes.length, sent);
  assert.deepEqual(
    disk.probes.slice(0, 3).map(probe => probe.wal),
    [100, 5000, 100]
  );
  // 每次的耗时只和它自己那次提交的起止比，不拿两次互相比：机器忙时等多久说不准
  for (const [index, { at, ms }] of disk.probes.entries()) {
    assert.ok(at <= committed[index].from && at + ms >= committed[index].to, `第 ${index + 1} 次没有量到整次提交`);
    assert.ok(at + ms <= positionsAt[index + 1], `第 ${index + 1} 次把查位置也算进去了`);
  }
});

it('命令还在途时空提交失败：错误交给调用方，进程不当场结束，清理照样做得到', async () => {
  const lost = new Error('Connection terminated unexpectedly');
  let queries = 0;
  const db = {
    query: async () => {
      if (++queries > 3) throw lost;
      return { rows: [{ bytes: 0 }] };
    }
  };
  // 每条都超出；补量的第一条要跑 20 毫秒，其间空提交断开
  const run = async () => {
    if (queries > 0) await new Promise(resolve => setTimeout(resolve, 20));
    return { at: performance.now(), ms: 60, server: 60 };
  };
  const options = { pause: () => Promise.resolve(), watchDisk: () => watchCommits(db) };
  await assert.rejects(measureCommand(run, options), lost);
});
