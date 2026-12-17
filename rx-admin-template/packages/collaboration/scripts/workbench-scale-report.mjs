// 工作台目标规模复测（ADMIN-US-248 AC#1）的门槛判定与对照表：预算表（故事技术笔记，提案）逐项对照 workbench-scale-benchmark.mjs 的结果。
// 用法：node workbench-scale-report.mjs <目标规模.json> [1000 个版本.json]，Markdown 写到标准输出；门槛项有超标时退出码为 1。
// 不依赖构建产物与数据库，GitHub Actions「Admin scale benchmark」的汇总 job 只检出 scripts 目录就能运行。
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

/** 预算表的门槛（目标规模下）。 */
export const budgets = {
  ordinaryMs: 50,
  pushMs: 300,
  pullMs: 100,
  behindMs: 500,
  cpuMs: 1500,
  memoryMb: 128,
  teamPageBytes: 50 * 1024,
  firstLoadDrift: 0.2
};
const changedPerCommit = 5;

/** 门槛项逐项判定：每项一行，`measured` 与 `limit` 同单位。 */
export function checks(report) {
  const rows = [];
  const gate = (item, measured, limit, unit) => rows.push({ item, measured, limit, unit, pass: measured <= limit });
  for (const [type, value] of Object.entries(report.ordinary))
    gate(`普通命令 ${type} 服务端 p95`, value.p95, budgets.ordinaryMs, 'ms');
  for (const size of [changedPerCommit, 100]) {
    gate(`推送上传改 ${size} 条 服务端 p95`, report[`upload${size}`].p95, budgets.pushMs, 'ms');
    gate(`一键合并到主干改 ${size} 条 服务端 p95`, report[`oneClick${size}`].p95, budgets.pushMs, 'ms');
  }
  const top = Math.max(...Object.keys(report.cap).map(Number));
  const cap = report.cap[top];
  gate(`合并已推送的分支 ${top} 条 Edge CPU p95`, cap.cpuMs.p95, budgets.cpuMs, 'ms');
  gate(`合并已推送的分支 ${top} 条 Edge 内存 p95`, cap.memoryMb.p95, budgets.memoryMb, 'MB');
  gate(`合并已推送的分支 ${top} 条 失败次数`, cap.failures, 0, '次');
  for (const lag of [1, 100])
    gate(`拉取落后 ${lag} 个版本 单次调用 p95`, report[`pull${lag}`].ms.p95, budgets.pullMs, 'ms');
  gate('起点落后 100 个版本 生成合并预览并合并 服务端 p95', report.behind100.serverMs.p95, budgets.behindMs, 'ms');
  gate('起点落后 100 个版本 生成合并预览并合并 Edge CPU p95', report.behind100.cpuMs.p95, budgets.cpuMs, 'ms');
  // 团队页体积按浏览器下载的响应体判定（预算出自 ADMIN-US-217 AC#6，retention-check 同样按 responseBytes 判定）
  gate(
    '团队页体积（响应体）',
    Math.max(report.teamPage.responseBytes, report.teamPage.after?.responseBytes ?? 0),
    budgets.teamPageBytes,
    'B'
  );
  return rows;
}

/** 两份结果（目标规模与 1000 个版本）的 Markdown 对照表；返回文本与是否全部门槛通过。 */
export function render(target, baseline) {
  const lines = [];
  const judged = checks(target);
  const scaleOf = r =>
    `${r.workspace.mainline} 个主干版本（库内 ${r.workspace.commits} 个版本、${r.workspace.changes} 条变更行）`;
  lines.push(`## 工作台规模复测（ADMIN-US-248 AC#1）`, '');
  lines.push(
    `- 目标规模：${scaleOf(target)}；记录 ${target.workspace.records} 条，已合并的变更请求 ${target.workspace.merged_requests}、合并预览 ${target.workspace.previews}、分支 ${target.workspace.branches}；回执 ${target.workspace.receipts}、审计 ${target.workspace.audit}、通知 ${target.workspace.notifications}；造数 ${Math.round(target.seedMs / 1000)} 秒`
  );
  if (baseline) lines.push(`- 对照规模：${scaleOf(baseline)}`);
  lines.push(
    `- 样本：每项 ${target.scale.samples} 个（合并总量一档 ${target.scale.capSamples} 个），取 p95；耗时为命令入口自报的 Server-Timing，CPU 与内存为测量模式下单个 worker 的关闭事件`,
    ''
  );
  lines.push('| 门槛项 | 实测 | 门槛 | 结果 |', '| --- | --- | --- | --- |');
  for (const check of judged)
    lines.push(
      `| ${check.item} | ${check.measured} ${check.unit} | ≤ ${check.limit} ${check.unit} | ${check.pass ? '✅' : '❌'} |`
    );
  lines.push('', '| 测量项（p95，括号内为中位数） | 目标规模 | 1000 个版本 | 增幅 |', '| --- | --- | --- | --- |');
  const metric = (name, pick) => {
    const a = pick(target);
    const b = baseline ? pick(baseline) : null;
    const growth = b ? `${Math.round(((a.p95 - b.p95) / b.p95) * 100)}%` : '—';
    const show = v => (v ? `${v.p95}（${v.median}）` : '—');
    lines.push(`| ${name} | ${show(a)} | ${show(b)} | ${growth} |`);
  };
  for (const type of Object.keys(target.ordinary)) metric(`普通命令 ${type}（ms）`, r => r.ordinary[type]);
  for (const size of [changedPerCommit, 100]) {
    metric(`推送上传改 ${size} 条（ms）`, r => r[`upload${size}`]);
    metric(`一键合并改 ${size} 条（ms）`, r => r[`oneClick${size}`]);
  }
  metric('起点落后 100 个版本：合并（ms）', r => r.behind100.serverMs);
  metric('起点落后 100 个版本：Edge CPU（ms）', r => r.behind100.cpuMs);
  metric('起点落后 100 个版本：Edge 内存（MB）', r => r.behind100.memoryMb);
  for (const tier of Object.keys(target.cap)) {
    metric(`合并已推送的分支 ${tier} 条：Edge CPU（ms）`, r => r.cap[tier]?.cpuMs);
    metric(`合并已推送的分支 ${tier} 条：Edge 内存（MB）`, r => r.cap[tier]?.memoryMb);
    metric(`合并已推送的分支 ${tier} 条：服务端（ms）`, r => r.cap[tier]?.serverMs);
  }
  metric('拉取落后 1 个（ms）', r => r.pull1.ms);
  metric('拉取落后 100 个（ms）', r => r.pull100.ms);
  metric('首次载入每页（ms）', r => r.firstLoad.pageMs);
  metric('团队页读取（ms）', r => r.teamPage.ms);
  lines.push('', '| 记录项 | 目标规模 | 1000 个版本 |', '| --- | --- | --- |');
  const record = (name, pick) => lines.push(`| ${name} | ${pick(target)} | ${baseline ? pick(baseline) : '—'} |`);
  record('拉取落后 1 / 100 个：读取块数', r => `${r.pull1.blocks} / ${r.pull100.blocks}`);
  record('拉取落后 1 / 100 个：返回字节', r => `${r.pull1.bytes} / ${r.pull100.bytes}`);
  record(
    '首次载入：页数 / 版本数 / 总时长',
    r => `${r.firstLoad.pages} / ${r.firstLoad.versions} / ${(r.firstLoad.totalMs / 1000).toFixed(1)} 秒`
  );
  record('首次载入：下载体积', r => `${(r.firstLoad.downloadBytes / 1048576).toFixed(1)} MiB`);
  record('首次载入：第一页（含初始记录的导入）', r => `${r.firstLoad.firstPageMs} ms`);
  record(
    `首次载入：第二页起首末各 ${target.firstLoad.window} 页均值与相差（门槛 20%，不判定）`,
    r => `${r.firstLoad.firstPagesMeanMs} / ${r.firstLoad.lastPagesMeanMs} ms，${Math.round(r.firstLoad.drift * 100)}%`
  );
  record(
    '团队页体积（响应体）：造数之后 / 全部合并之后',
    r => `${r.teamPage.responseBytes} B / ${r.teamPage.after?.responseBytes ?? '—'} B`
  );
  record(
    '团队页对象序列化（不判定）：造数之后 / 全部合并之后',
    r => `${r.teamPage.bytes} B / ${r.teamPage.after?.bytes ?? '—'} B`
  );
  record(
    '一次推送并合并（改 5 条）的存储增量：配额口径 / 数据库',
    r => `${r.storagePerMerge.quotaBytes} B / ${r.storagePerMerge.databaseBytes} B`
  );
  record('合并总量一档失败次数', r =>
    Object.entries(r.cap)
      .map(([tier, value]) => `${tier}: ${value.failures}`)
      .join('，')
  );
  const pass = judged.every(check => check.pass);
  lines.push(
    '',
    pass ? '**结论：门槛项全部在预算内。**' : (
      `**结论：超标项 ${judged
        .filter(check => !check.pass)
        .map(check => check.item)
        .join('；')}。**`
    )
  );
  return { text: `${lines.join('\n')}\n`, pass };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const baseline = process.argv[3] ? JSON.parse(await readFile(process.argv[3], 'utf8')) : null;
  const { text, pass } = render(target, baseline);
  process.stdout.write(text);
  if (!pass) process.exitCode = 1;
}
