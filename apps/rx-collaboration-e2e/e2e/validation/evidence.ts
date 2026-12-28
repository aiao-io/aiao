import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 技术验证的数据目录（ADMIN-US-226，不进 Git）：`apps/rx-collaboration-e2e/evidence/`。验证记录引用的历次数据在管理端模板的
 * `requirements/plans/evidence/sync-workbench-validation/`，要更新时从这里拷过去。
 */
const evidenceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../evidence');

/** 把一项验证的实测数据写成 JSON（带测得时间），供验证记录引用。 */
export async function saveEvidence(name: string, data: unknown): Promise<void> {
  await mkdir(evidenceRoot, { recursive: true });
  await writeFile(
    path.join(evidenceRoot, `${name}.json`),
    `${JSON.stringify({ measuredAt: new Date().toISOString(), data }, null, 2)}\n`
  );
}
