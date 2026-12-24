import { checkRecords } from '../checks.js';
import type { Check, Records, Workspace } from '../model.js';
import { schemaModel } from '../schema.js';
import { reportedViolations } from '../team-commands/errors.js';

export { reportedViolations };

/**
 * 共享记录在新清单下的违规明细：先看结构，实体不在清单里报在 `$record` 上、字段不在清单里逐个报出；
 * 结构都符合时再按新清单检查全部记录。结构不符的记录无法再按关联与唯一性检查，所以有结构问题时只报结构问题。
 * 系统字段也是清单里的字段（`EntityModel.accepts()`）：浏览器推送的记录都带着创建与修改的时间、创建人与修改人。
 * 部署登记（`schema-deploy.ts` 的 `deploySchema()`）用；特殊业务检查只作用于合并的改动，不参与这里的全量校验。
 *
 * @param schema - 新清单
 * @param records - 主干的全部记录
 * @returns 违规明细（按记录标识排序）
 */
export function schemaViolations(schema: Workspace['schema'], records: Records): Check[] {
  const model = schemaModel(schema);
  const structural: Check[] = [];
  for (const id of Object.keys(records).sort()) {
    const row = records[id];
    const entity = model.entity(row.entity);
    if (!entity) structural.push({ recordId: id, field: '$record', message: '实体不受支持' });
    for (const field of entity ? Object.keys(row.fields) : [])
      if (!entity!.accepts(field)) structural.push({ recordId: id, field, message: '字段不受支持' });
  }
  return structural.length ? structural : checkRecords(schema, records);
}
