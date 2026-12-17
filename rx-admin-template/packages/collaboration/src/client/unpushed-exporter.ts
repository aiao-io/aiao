/**
 * 「导出修改清单」的轻量入口（ADMIN-US-234 AC#1、AC#4、AC#5）：退出确认与「此设备上的数据」在首屏的账号菜单里，不能为了导出去加载
 * 协作包其余部分。同步工作台内核接上控制器时在这里登记导出函数（逐条切到有未推送修改的分支读清单、读完切回、在浏览器本地生成文件
 * 下载），入口按钮只调用它。
 *
 * @remarks
 * 本页没有加载内核、或还没进入工作台时没有登记：按钮保留、可聚焦但停用，经 `aria-describedby` 读出原因（同同步按钮的停用写法）。
 */
import { button, element } from './elements.js';

/** 导出函数：交回导出的分支条数（0 表示没有可导出的修改）。 */
export type UnpushedExporter = () => Promise<number>;

let current: UnpushedExporter | undefined;
const listeners = new Set<() => void>();

/**
 * 登记导出函数（同步工作台内核接上控制器时）。
 *
 * @param exporter - 导出函数
 * @returns 撤销登记（只撤自己登记的那一个）
 */
export function registerUnpushedExporter(exporter: UnpushedExporter): () => void {
  current = exporter;
  for (const listener of [...listeners]) listener();
  return () => {
    if (current !== exporter) return;
    current = undefined;
    for (const listener of [...listeners]) listener();
  };
}

/**
 * 订阅登记的变化（打开应用时的提醒条早于内核出现：内核登记之后换上可用的按钮）。
 *
 * @param listener - 登记或撤销时调用
 * @returns 取消订阅
 */
export function subscribeUnpushedExporter(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 停用原因的标识计数（同一页可能同时有几个导出按钮）。 */
let reasons = 0;

/** 导出进行中（同一页只做一次）：期间重绘出来的按钮停用并标明进行中，结束时一并恢复（ADMIN-US-268 AC#8）。 */
let exporting = false;
/** 导出进行中画出来、等结束时恢复的按钮。 */
const waiting = new Set<HTMLButtonElement>();

/** 按钮标明进行中或恢复可用。 */
function markBusy(node: HTMLButtonElement, busy: boolean): void {
  node.disabled = busy;
  if (busy) node.setAttribute('aria-busy', 'true');
  else node.removeAttribute('aria-busy');
}

/**
 * 做一次导出：已有一次在进行时什么都不做；结束时恢复期间画出来的按钮。
 *
 * @param exporter - 导出函数
 * @param failed - 导出失败时交回可读原因
 */
async function runExport(exporter: UnpushedExporter, failed: (message: string) => void): Promise<void> {
  if (exporting) return;
  exporting = true;
  try {
    await exporter().catch((error: unknown) => failed(error instanceof Error ? error.message : '操作失败'));
  } finally {
    exporting = false;
    for (const node of waiting) markBusy(node, false);
    waiting.clear();
  }
}

/**
 * 导出按钮（`unpushed-export`）：覆盖工作台全部有未推送修改的分支，一个文件。导出进行中画出来的按钮停用并带 `aria-busy`，点它不会
 * 再导出一次，导出结束后恢复可用。
 *
 * @param failed - 导出失败时交回可读原因
 * @returns 按钮，停用时连同原因一起放在一个容器里
 */
export function unpushedExportButton(failed: (message: string) => void): HTMLElement {
  const exporter = current;
  const node = button(
    '导出修改清单',
    async () => {
      if (exporter) await runExport(exporter, failed);
    },
    false,
    { tone: 'ghost', icon: 'download', testid: 'unpushed-export' }
  );
  if (exporter) {
    if (exporting) {
      markBusy(node, true);
      waiting.add(node);
    }
    return node;
  }
  // 本页没有开着工作台：保留、可聚焦但停用，读出原因
  const reason = element('span', '进入工作台后才能导出修改清单', 'sr-only');
  reason.id = `unpushed-export-reason-${++reasons}`;
  node.setAttribute('aria-disabled', 'true');
  node.setAttribute('aria-describedby', reason.id);
  node.classList.add('btn-disabled');
  const wrapper = element('span', '', 'contents');
  wrapper.append(node, reason);
  return wrapper;
}
