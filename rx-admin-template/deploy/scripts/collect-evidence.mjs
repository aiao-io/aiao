/**
 * 汇总本地预演的证据（ADMIN-US-217），Nx 目标 `rx-admin-template:collect-evidence`（`-- --out <目录> [--force]`，默认
 * `deploy/evidence/local-preview-<日期>/`）：从 `.state/` 取各验收脚本最近一次的结果、发布记录与对部署地址跑的 e2e 记录，
 * 写成可以入库的 JSON（每个 AC 一份）与产品结构导出 `ac1-product-schema.sql`。
 * ADMIN-US-270（D-39，本地版）的结果另以 `us270-` 开头，不与上面按 ADMIN-US-217 的 AC 编号的 `ac*-` 文件撞名：
 * `us270-ac11-backup-drill.json`（`backup-drill` 的整库备份与恢复）、`us270-ac7-edge-resource.json` 与 `us270-growth.json`
 * （`rx-collaboration:benchmark-edge` 与 `benchmark-growth` 的报告：两个基准只在设了 `BENCH_OUT` 时写报告，CI 的部署验收
 * 把它指到 `.state/acceptance/benchmark-edge-<时刻>.json` 与 `benchmark-growth-<时刻>.json`；本机要收集时同样设好再跑）。
 * 输出目录：不存在或为空就直接写；非空时只有在 `deploy/evidence/` 之下并加 `--force` 才先清空再写，其余一律报错退出、
 * 不删任何东西（默认目录同一天重跑也是如此：已有证据不静默抹掉，见 `lib/evidence-target.mjs`）。
 * 先把要写的内容全部取到手，再动输出目录：缺哪项验收结果时，已有的证据原样留着。
 * 写完之后逐字节搜 `.env.local` 里每个密钥的原值，出现任何一个就删掉输出并报错——证据文件不得带密钥。
 * 所有证据都是本地预演（⚠️），不能替代真实部署环境的证据。
 */
import path from 'node:path';
import { loadEnv } from './lib/env.mjs';
import { readEvidence, writeEvidence } from './lib/evidence-files.mjs';
import { parseEvidenceArgs, planEvidenceOutput } from './lib/evidence-target.mjs';
import { productRoot, stateRoot } from './lib/paths.mjs';

/** 已入库的证据都在这下面（`local-preview-<日期>/`）。 */
const evidenceRoot = path.join(productRoot, 'deploy', 'evidence');

async function main() {
  // 参数与输出目录先校验：不满足规则就在这里报错退出，此时还没读任何结果、没删任何东西
  const { out, replace } = await planEvidenceOutput(parseEvidenceArgs(process.argv.slice(2)), {
    evidenceRoot,
    date: new Date().toISOString().slice(0, 10)
  });
  const evidence = await readEvidence(stateRoot);
  const written = await writeEvidence(evidence, { out, replace, env: await loadEnv() });
  console.info(`✅ 证据已写到 ${path.relative(process.cwd(), out)}（${written} 个文件，不含任何密钥原值）`);
}

await main();
