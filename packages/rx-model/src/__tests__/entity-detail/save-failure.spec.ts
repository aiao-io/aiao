/**
 * 保存失败的归因与文案（US-105 T3）。
 *
 * 元数据取自真实实体声明，约束名由引擎的同一个函数算出；错误按适配器抛出的样子构造。
 */
import {
  AiaoRxCheckViolationError,
  AiaoRxExclusionViolationError,
  AiaoRxReadOnlyError,
  AiaoRxUniqueViolationError,
  checkConstraintName,
  compileExclusionConstraint,
  Entity,
  EntityBase,
  getEntityMetadata,
  NetworkOfflineError,
  PermissionDeniedError,
  PropertyType,
  RelationKind,
  type EntityMetadata,
  type PermissionViolation
} from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { StaleActiveBranchError, WorkingTreeRecordBaselineChangedError } from '@aiao/rx-plugin-working-tree';
import { describe, expect, it } from 'vitest';
import { formatEntitySaveError } from '../../entity-detail/save-error.js';
import {
  attributeEntitySaveFailure,
  modelEnMessages,
  modelMessages,
  type EntityFormData,
  type FormFieldConfig,
  type ModelI18n
} from '../../headless.js';
import { defaultModelI18n } from '../../i18n.js';
import { localizeEntityMetadata } from '../../localized-metadata.js';

@Entity({
  name: 'SaveFailureLine',
  namespace: 'save_failure',
  properties: [{ name: 'label', type: PropertyType.string }],
  relations: [
    { name: 'bookings', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'SaveFailureBooking', mappedProperty: 'line' }
  ]
})
class SaveFailureLine extends EntityBase {}

@Entity({
  name: 'SaveFailureBooking',
  namespace: 'save_failure',
  tableName: 'save_failure_booking',
  properties: [
    { name: 'label', columnName: 'booking_label', type: PropertyType.string, unique: true },
    { name: 'unitFrom', columnName: 'unit_from', type: PropertyType.integer, nullable: true },
    { name: 'unitTo', columnName: 'unit_to', type: PropertyType.integer, nullable: true },
    { name: 'effectiveFrom', columnName: 'effective_from', type: PropertyType.date, nullable: true },
    { name: 'effectiveTo', columnName: 'effective_to', type: PropertyType.date, nullable: true }
  ],
  relations: [
    { name: 'line', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'SaveFailureLine', mappedProperty: 'bookings' }
  ],
  checks: [
    { name: 'unit_range', rule: { combinator: 'and', rules: [{ field: 'unitFrom', operator: '<=', ref: 'unitTo' }] } }
  ],
  exclusions: [
    {
      name: 'no_overlap',
      equal: ['lineId'],
      ranges: [
        { from: 'effectiveFrom', to: 'effectiveTo', bounds: '[)' },
        { from: 'unitFrom', to: 'unitTo', bounds: '[]' }
      ]
    }
  ]
})
class SaveFailureBooking extends EntityBase {}

const metadata = getEntityMetadata(SaveFailureBooking);
const lineMetadata = getEntityMetadata(SaveFailureLine);
const checkName = checkConstraintName(metadata, [...metadata.checkMap.values()][0]!);
const exclusionName = compileExclusionConstraint(metadata, [...metadata.exclusionMap.values()][0]!).name;

const submitted: EntityFormData = {
  label: '甲',
  unitFrom: 9,
  unitTo: 1,
  effectiveFrom: '2026-01-01',
  effectiveTo: null,
  lineId: 'line-1',
  note: '备注'
};
const fields: FormFieldConfig[] = [
  { field: 'label', displayName: '名称', type: 'string' },
  { field: 'unitFrom', displayName: '起始单位', type: 'integer' },
  { field: 'unitTo', displayName: '结束单位', type: 'integer' },
  { field: 'effectiveFrom', displayName: '生效日期', type: 'date' },
  { field: 'effectiveTo', displayName: '失效日期', type: 'date' },
  { field: 'lineId', displayName: '产线', type: 'manyToOne' }
];

const sql = new Error('UNIQUE constraint failed: save_failure$save_failure_booking.booking_label');
const uniqueError = (constrained: readonly string[], entity = metadata): AiaoRxUniqueViolationError =>
  new AiaoRxUniqueViolationError(entity.namespace, entity.name, constrained[0]!, sql, constrained);
const checkError = (conflicts: { column: string; value: unknown }[], constraint = checkName) =>
  new AiaoRxCheckViolationError(metadata.name, constraint, conflicts, sql);
const exclusionError = (constraint = exclusionName) =>
  new AiaoRxExclusionViolationError(metadata.name, constraint, [], sql);
const denied = (...violations: PermissionViolation[]) => new PermissionDeniedError(violations);
const rule = (scope: string | null, reason: 'missing-permission' | 'grants-unknown' = 'missing-permission') => ({
  namespace: metadata.namespace,
  entity: metadata.name,
  operation: 'create' as const,
  id: 'b-1',
  scope,
  requires: 'booking:write',
  reason
});

describe('attributeEntitySaveFailure', () => {
  it.each<[string, unknown, string, string[]]>([
    ['单字段唯一', uniqueError(['label']), 'unique', ['label']],
    ['联合唯一', uniqueError(['label', 'lineId']), 'unique', ['label', 'lineId']],
    ['CHECK', checkError([]), 'check', ['unitFrom', 'unitTo']],
    ['区间排他', exclusionError(), 'exclusion', ['lineId', 'effectiveFrom', 'effectiveTo', 'unitFrom', 'unitTo']],
    ['记录已删除', new WorkingTreeRecordBaselineChangedError([]), 'precondition', []],
    [
      '预期分支不符',
      new StaleActiveBranchError({ branchId: 'a', activationRevision: 1 }, { branchId: 'b', activationRevision: 2 }),
      'precondition',
      []
    ],
    ['没有权限', denied(rule('tenant:b')), 'permission', []],
    ['只读实例', new AiaoRxReadOnlyError('create', metadata.name), 'permission', []],
    ['连接中断', new NetworkOfflineError(new Error('fetch failed')), 'network', []],
    ['未知异常', sql, 'unknown', []],
    ['抛出的不是 Error', '写入被拒', 'unknown', []]
  ])('%s', (_name, error, kind, constrained) => {
    const failure = attributeEntitySaveFailure(error, submitted, metadata);
    expect(failure).toEqual({
      kind,
      fields: constrained,
      submitted: Object.fromEntries(constrained.map(field => [field, submitted[field]])),
      cause: error
    });
    expect(failure.cause).toBe(error);
  });

  it('按语言换过显示名的元数据同样能归因', () => {
    const messages = { [`entity.${metadata.namespace}.${metadata.name}.property.label`]: 'Label' };
    const runtime = new I18n({ locale: 'en', catalogs: [{ locale: 'en', namespace: 'rx-model', messages }] });
    const localized = localizeEntityMetadata(metadata, runtime);
    expect(localized).not.toBe(metadata);
    expect(attributeEntitySaveFailure(uniqueError(['label']), submitted, localized).fields).toEqual(['label']);
    expect(attributeEntitySaveFailure(checkError([]), submitted, localized).fields).toEqual(['unitFrom', 'unitTo']);
    expect(attributeEntitySaveFailure(exclusionError(), submitted, localized).fields).toHaveLength(5);
    runtime.destroy();
  });

  it('submitted 是提交那一刻的副本，之后改草稿不影响它', () => {
    const data: EntityFormData = { label: ['甲'] };
    const failure = attributeEntitySaveFailure(uniqueError(['label']), data, metadata);
    (data['label'] as string[]).push('乙');
    expect(failure.submitted).toEqual({ label: ['甲'] });
  });

  it.each<[string, unknown, string]>([
    ['其他实体的唯一冲突', uniqueError(['label'], lineMetadata), 'unique'],
    ['同名不同命名空间的唯一冲突', new AiaoRxUniqueViolationError('other', metadata.name, 'label', sql), 'unique'],
    ['其他实体的 CHECK', new AiaoRxCheckViolationError(lineMetadata.name, checkName, [], sql), 'check'],
    ['同名实体上没声明过的 CHECK', checkError([], 'ck_other_12345678'), 'check'],
    ['其他实体的区间排他', new AiaoRxExclusionViolationError(lineMetadata.name, exclusionName, [], sql), 'exclusion'],
    ['同名实体上没声明过的区间排他', exclusionError('ex_other_12345678'), 'exclusion']
  ])('%s：fields 为空', (_name, error, kind) => {
    expect(attributeEntitySaveFailure(error, submitted, metadata)).toMatchObject({ kind, fields: [], submitted: {} });
  });

  it.each([uniqueError(['label']), checkError([]), exclusionError()])(
    '不传元数据时约束错误不归到字段：$name',
    error => {
      expect(attributeEntitySaveFailure(error, submitted).fields).toEqual([]);
    }
  );

  it.each<[string, { column: string; value: unknown }[]]>([
    ['缺列', [{ column: 'unit_from', value: 9 }]],
    [
      '重复',
      [
        { column: 'unit_from', value: 9 },
        { column: 'unit_to', value: 1 },
        { column: 'unit_from', value: 8 },
        { column: 'unit_to', value: 2 }
      ]
    ]
  ])('CHECK 的 conflicts %s时 fields 仍完整', (_name, conflicts) => {
    expect(attributeEntitySaveFailure(checkError(conflicts), submitted, metadata).fields).toEqual([
      'unitFrom',
      'unitTo'
    ]);
  });
});

describe('formatEntitySaveError 的受控文案', () => {
  const text = (error: unknown, shown: FormFieldConfig[] = fields, i18n?: ModelI18n, owner?: EntityMetadata) =>
    formatEntitySaveError(error, owner ?? metadata, shown, i18n);

  it.each<[string, unknown, string]>([
    ['单字段唯一', uniqueError(['label']), '名称已存在，请使用其他名称。'],
    ['联合唯一', uniqueError(['lineId', 'label']), '名称和产线的组合已存在，请调整其中一项。'],
    ['CHECK', checkError([]), '起始单位和结束单位不符合数据规则，请检查后修改。'],
    ['区间排他', exclusionError(), '起始单位、结束单位、生效日期、失效日期和产线与已有记录的范围重叠，请调整。'],
    [
      '其他实体的约束',
      uniqueError(['label'], lineMetadata),
      '有一项不能在此修改的内容与已有数据冲突，请检查关联记录或联系管理员。'
    ],
    ['一个作用域没有权限', denied(rule('tenant:b')), '没有在 tenant:b 保存的权限，请联系管理员。'],
    [
      '多个作用域没有权限，重复的只列一次',
      denied(rule('tenant:a'), rule('tenant:b'), rule('tenant:a')),
      '没有在 tenant:a和tenant:b 保存的权限，请联系管理员。'
    ],
    ['作用域属性没有值', denied(rule(null)), '没有保存权限，请联系管理员。'],
    [
      '只许系统写',
      denied({ namespace: metadata.namespace, entity: metadata.name, operation: 'create' }),
      '没有保存权限，请联系管理员。'
    ],
    ['只读实例', new AiaoRxReadOnlyError('create'), '没有保存权限，请联系管理员。'],
    ['授权还没取到', denied(rule('tenant:b', 'grants-unknown')), '还没有取到权限信息，请稍后重试。'],
    [
      '既有确实没有权限的、也有授权没取到的：重试解决不了，按没有权限说',
      denied(rule('tenant:a', 'grants-unknown'), rule('tenant:b')),
      '没有在 tenant:b 保存的权限，请联系管理员。'
    ],
    ['连接中断', new NetworkOfflineError(new Error('fetch failed')), '连接中断，请恢复连接后重试。已填写内容已保留。'],
    ['未知', sql, '保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。']
  ])('%s', (_name, error, message) => {
    expect(text(error)).toBe(message);
  });

  it('除分支不符与记录已删除外，文案不含 SQL、物理名、约束名与原始消息', () => {
    const errors = [
      uniqueError(['label']),
      uniqueError(['label', 'lineId']),
      checkError([{ column: 'unit_from', value: 9 }]),
      exclusionError(),
      denied(rule('tenant:b')),
      new AiaoRxReadOnlyError('create', metadata.name),
      new NetworkOfflineError(new Error('getaddrinfo ENOTFOUND db.internal')),
      sql
    ];
    for (const error of errors) {
      for (const shown of [fields, []]) {
        const message = text(error, shown);
        expect(message).not.toContain(error.message);
        expect(message).not.toMatch(
          /constraint|save_failure|booking_label|unit_from|ck_|ex_|SaveFailure|label|lineId|ENOTFOUND|booking:write/
        );
      }
    }
  });

  it('字段名的连接词跟着文案实际所用的语言走，不看运行环境的默认语言', () => {
    // 三端组件传进来的运行时只有这几个成员：没有宿主运行时时连 resolve 都没有
    const builtIn: ModelI18n = { t: defaultModelI18n.t, changes$: defaultModelI18n.changes$ };
    const joint = uniqueError(['label', 'lineId']);
    expect(text(joint, fields, builtIn)).toBe('名称和产线的组合已存在，请调整其中一项。');

    // 界面语言是英文、但宿主没有注册英文目录：文案回退到中文，连接词也用中文
    const runtime = new I18n({ locale: 'en', defaultLocale: 'zh-Hans', catalogs: modelMessages });
    expect(text(joint, fields, { t: runtime.t, resolve: runtime.resolve })).toBe(
      '名称和产线的组合已存在，请调整其中一项。'
    );
    runtime.destroy();

    // 宿主自己实现的 resolve 不一定给出 locale
    const custom: ModelI18n = { t: defaultModelI18n.t, resolve: key => ({ value: key }) };
    expect(text(joint, fields, custom)).toBe('名称和产线的组合已存在，请调整其中一项。');
  });

  it('字段名按当前语言连接，英文目录同样齐全', () => {
    const runtime = new I18n({
      locale: 'en',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    const english = fields.map((field, index) => ({ ...field, displayName: `Field ${index}` }));
    expect(text(uniqueError(['label']), english, runtime)).toBe('Field 0 is already in use. Use a different Field 0.');
    expect(text(uniqueError(['label', 'lineId']), english, runtime)).toBe(
      'The combination of Field 0 and Field 5 already exists. Change one of them.'
    );
    expect(text(denied(rule('tenant:a'), rule('tenant:b')), english, runtime)).toBe(
      'You do not have permission to save in tenant:a and tenant:b. Contact an administrator.'
    );
    expect(text(sql, english, runtime)).toBe(
      'Save failed. Try again. If it still fails, contact an administrator. What you entered has been kept.'
    );
    runtime.destroy();
  });
});
