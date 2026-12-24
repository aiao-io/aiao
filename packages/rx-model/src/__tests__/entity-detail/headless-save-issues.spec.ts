/**
 * 详情控制器的问题清单、摘要与焦点（US-105 T4）。
 *
 * 「换会话」与「改草稿」分开计：前者清掉一切、迟到的结果只抛给原调用方；后者只影响相关字段的保存失败。
 */
import { AiaoRxUniqueViolationError, Entity, EntityBase, getEntityMetadata, PropertyType } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { describe, expect, it, vi } from 'vitest';
import {
  createEntityDetailController,
  modelEnMessages,
  modelMessages,
  saveEntityDetail,
  type DetailTab,
  type EntityDetailController,
  type EntityDetailControllerOptions,
  type EntityFormData,
  type FormFieldConfig
} from '../../headless.js';

@Entity({
  name: 'SaveIssueAsset',
  namespace: 'save_issues',
  properties: [
    { name: 'name', type: PropertyType.string },
    { name: 'category', type: PropertyType.string },
    { name: 'tenant', type: PropertyType.string }
  ],
  indexes: [{ name: 'asset_identity', properties: ['name', 'category'], unique: true }]
})
class SaveIssueAsset extends EntityBase {}

const metadata = getEntityMetadata(SaveIssueAsset);
const fields: FormFieldConfig[] = [
  { field: 'name', displayName: '名称', type: 'string', required: true },
  { field: 'category', displayName: '分类', type: 'string' },
  { field: 'price', displayName: '价格', type: 'integer' },
  { field: 'note', displayName: '备注', type: 'string', required: true },
  { field: 'ownerId', displayName: '负责人', type: 'manyToOne', relatedEntityName: 'User' },
  { field: 'tenant', displayName: '租户', type: 'string', hidden: true }
];
const data = { name: '甲', category: '一类', price: 1, note: '备注', ownerId: null, tenant: 't1' };
const basic: DetailTab = { key: 'basic', label: '基本信息', type: 'form' };
const related: DetailTab = { ...basic, key: 'related', type: 'table' } as DetailTab;

const conflictOn = (...constrained: string[]): AiaoRxUniqueViolationError =>
  new AiaoRxUniqueViolationError(
    metadata.namespace,
    metadata.name,
    constrained[0]!,
    new Error('UNIQUE constraint failed'),
    constrained
  );
const unknownFailure = new Error('SQLITE_IOERR: disk I/O error');

const create = (options: Partial<EntityDetailControllerOptions> = {}): EntityDetailController =>
  createEntityDetailController({ fields, data, mode: 'edit', tabs: [basic, related], ...options });

const failSave = async (detail: EntityDetailController, error: unknown): Promise<void> => {
  await expect(detail.save(() => Promise.reject(error), { metadata })).rejects.toBe(error);
};

/** 发起一次保存并停在落库回调里；`fail` / `succeed` 给出结局并等保存收尾 */
const startSave = async (detail: EntityDetailController) => {
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const saving = saveEntityDetail(
    detail,
    () => {
      entered.resolve();
      return gate.promise;
    },
    { metadata }
  );
  await entered.promise;
  return {
    fail: async (error: unknown): Promise<void> => {
      gate.reject(error);
      await expect(saving).rejects.toBe(error);
    },
    succeed: async () => {
      gate.resolve();
      return saving;
    }
  };
};

const messages = (detail: EntityDetailController): string[] => detail.snapshot.issues.map(issue => issue.message);
const recordEvents = (detail: EntityDetailController): string[] => {
  const events: string[] = [];
  detail.subscribe((_snapshot, event) => events.push(event.type));
  return events;
};

const NAME_TAKEN = '名称已存在，请使用其他名称。';
const UNKNOWN = '保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。';

describe('保存失败进入问题清单', () => {
  it('打开时没有问题；失败后给出归因、原始异常与问题，草稿保留', async () => {
    const detail = create();
    expect(detail.snapshot).toMatchObject({ issues: [], saveFailure: null, summaryVisible: false, error: null });
    detail.setField('note', '改过');
    const error = conflictOn('name');
    await failSave(detail, error);
    expect(detail.snapshot).toMatchObject({
      error,
      open: true,
      saving: false,
      saveFailure: { kind: 'unique', fields: ['name'], submitted: { name: '甲' } },
      issues: [{ key: 'save', source: 'save', fields: ['name'], message: NAME_TAKEN }],
      form: { data: { note: '改过' } }
    });
    expect(detail.snapshot.saveFailure?.cause).toBe(error);
  });

  it('不传元数据时约束错误按表单级提示', async () => {
    const detail = create();
    const error = conflictOn('name');
    await expect(detail.save(() => Promise.reject(error))).rejects.toBe(error);
    expect(detail.snapshot.issues).toMatchObject([{ fields: [] }]);
  });
});

describe('改草稿时保存失败的去留', () => {
  it.each<[string, (detail: EntityDetailController) => unknown]>([
    ['改相关字段', detail => detail.setField('name', '乙')],
    ['改联合约束的另一个字段', detail => detail.setField('category', '二类')]
  ])('%s即清除', async (_name, edit) => {
    const detail = create();
    await failSave(detail, conflictOn('name', 'category'));
    edit(detail);
    expect(detail.snapshot).toMatchObject({ saveFailure: null, error: null, issues: [], summaryVisible: false });
  });

  it('相关字段的输入没通过解析同样清除，不把旧失败挂在新输入上', async () => {
    const detail = create();
    await failSave(detail, conflictOn('price'));
    detail.setField('price', '1a');
    expect(detail.snapshot.saveFailure).toBeNull();
  });

  it('改无关字段保留，包括无关字段的输入没通过解析', async () => {
    const detail = create();
    await failSave(detail, conflictOn('name'));
    detail.setField('note', '改过');
    detail.setField('price', '1a');
    expect(messages(detail)).toEqual([NAME_TAKEN]);
    expect(detail.snapshot.error).toBeInstanceOf(AiaoRxUniqueViolationError);
  });

  it('没有归因的失败、约束只涉及隐藏字段的失败，改任意字段即清除', async () => {
    for (const error of [unknownFailure, conflictOn('tenant')]) {
      const detail = create();
      await failSave(detail, error);
      expect(detail.snapshot.issues).toMatchObject([{ fields: [] }]);
      detail.setField('note', '改过');
      expect(detail.snapshot).toMatchObject({ saveFailure: null, error: null, issues: [] });
    }
  });
});

describe('不改草稿的动作', () => {
  /** 第三项是这个动作必须真的发出的表单事件：没发出就等于没测到 */
  const actions: [string, (detail: EntityDetailController) => unknown, string][] = [
    [
      '更新字段配置',
      detail => detail.form.setFields(fields.map(field => ({ ...field, displayName: `${field.displayName}*` }))),
      'reset'
    ],
    [
      '揭示字段',
      detail => {
        // 价格没有值：把它改成必填就有了一个没揭示的错误，草稿没有动过
        detail.form.setFields(fields.map(field => (field.field === 'price' ? { ...field, required: true } : field)));
        detail.form.touchField('price');
      },
      'visibilityChanged'
    ],
    ['定位字段', detail => detail.focusField('name'), 'focusRequested'],
    ['切页签前的校验', detail => detail.validate(), 'validationChanged'],
    [
      '换关系候选',
      detail => detail.form.setRelatedEntityProvider(() => [{ id: 'u1', displayName: '某人' }]),
      'relatedItemsChanged'
    ]
  ];

  /** 执行动作，并确认它确实发出了预期的表单事件 */
  const perform = (detail: EntityDetailController, act: (detail: EntityDetailController) => unknown, type: string) => {
    const emitted: string[] = [];
    detail.form.subscribe((_snapshot, event) => emitted.push(event.type));
    act(detail);
    expect(emitted).toContain(type);
  };

  it.each(actions)('%s不清保存失败', async (_name, act, type) => {
    const detail = create({ data: { ...data, price: null } });
    await failSave(detail, conflictOn('name'));
    perform(detail, act, type);
    expect(detail.snapshot.saveFailure?.fields).toEqual(['name']);
  });

  it.each(actions)('%s不作废进行中的保存', async (_name, act, type) => {
    const detail = create({ data: { ...data, price: null } });
    const saving = await startSave(detail);
    perform(detail, act, type);
    await expect(saving.succeed()).resolves.toBe('saved');
    expect(detail.snapshot).toMatchObject({ open: false, saving: false });
  });

  it('保存期间再次提交表单不作废进行中的保存', async () => {
    const detail = create();
    const saving = await startSave(detail);
    expect(detail.form.submit().valid).toBe(true);
    await expect(saving.succeed()).resolves.toBe('saved');
  });

  it('显示名变化后文案跟着更新', async () => {
    const detail = create();
    await failSave(detail, conflictOn('name'));
    detail.form.setFields(fields.map(field => (field.field === 'name' ? { ...field, displayName: '资产名' } : field)));
    expect(messages(detail)).toEqual(['资产名已存在，请使用其他资产名。']);
  });

  it.each(['readonly', 'hidden'] as const)('相关字段变成 %s：改按表单级提示，由摘要显示', async flag => {
    const detail = create();
    await failSave(detail, conflictOn('name'));
    expect(detail.snapshot.summaryVisible).toBe(false);
    detail.form.setFields(fields.map(field => (field.field === 'name' ? { ...field, [flag]: true } : field)));
    expect(detail.snapshot).toMatchObject({ issues: [{ key: 'save', fields: [] }], summaryVisible: true });
  });

  it('只有保存失败、没有校验错误时切换语言，问题文案同样更新并通知', async () => {
    const i18n = new I18n({
      defaultLocale: 'zh-Hans',
      deviceLocale: 'zh-Hans',
      catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
    });
    const detail = create({ i18n });
    await failSave(detail, conflictOn('name'));
    const listener = vi.fn();
    detail.subscribe(listener);
    await i18n.setLocale('en');
    expect(messages(detail)).toEqual(['名称 is already in use. Use a different 名称.']);
    expect(listener).toHaveBeenCalled();

    detail.dispose();
    expect(i18n.changes$.observed).toBe(false);
    i18n.destroy();
  });
});

describe('再次提交', () => {
  it('校验不通过的再次提交清掉旧保存失败，只剩校验问题', async () => {
    const detail = create();
    await failSave(detail, conflictOn('name'));
    detail.setField('note', '');
    const events = recordEvents(detail);
    await expect(saveEntityDetail(detail, vi.fn(), { metadata })).resolves.toBe('invalid');
    expect(events).toContain('submitRejected');
    expect(detail.snapshot).toMatchObject({
      saveFailure: null,
      error: null,
      issues: [{ key: 'field:note', source: 'validation' }]
    });
  });

  it('修正后重试只调用一次落库回调，成功后问题清空', async () => {
    const detail = create();
    await failSave(detail, conflictOn('name'));
    detail.setField('name', '乙');
    const persist = vi.fn();
    await expect(saveEntityDetail(detail, persist, { metadata })).resolves.toBe('saved');
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledWith(expect.objectContaining({ data: { ...data, name: '乙' } }));
    expect(detail.snapshot).toMatchObject({ open: false, issues: [], error: null, summaryVisible: false });
  });
});

describe('保存期间改过草稿，之后收到失败', () => {
  it.each<[string, (detail: EntityDetailController) => unknown, AiaoRxUniqueViolationError | Error, string[]]>([
    ['只改了无关字段：照常显示', detail => detail.setField('note', '改过'), conflictOn('name'), [NAME_TAKEN]],
    [
      '相关字段改过又改回提交值：照常显示',
      detail => {
        detail.setField('name', '乙');
        detail.setField('name', '甲');
      },
      conflictOn('name'),
      [NAME_TAKEN]
    ],
    ['相关字段值已变：不显示', detail => detail.setField('name', '乙'), conflictOn('name'), []],
    ['联合约束有一个字段变了：不显示', detail => detail.setField('category', '二'), conflictOn('name', 'category'), []],
    ['相关字段有没通过解析的输入：不显示', detail => detail.setField('price', '1a'), conflictOn('price'), []],
    ['没有归因的失败：照常显示', detail => detail.setField('note', '改过'), unknownFailure, [UNKNOWN]]
  ])('%s', async (_name, edit, error, expected) => {
    const detail = create();
    const saving = await startSave(detail);
    edit(detail);
    const events = recordEvents(detail);
    await saving.fail(error);
    expect(messages(detail)).toEqual(expected);
    expect(detail.snapshot.error).toBe(expected.length > 0 ? error : null);
    expect(events).toEqual([expected.length > 0 ? 'saveFailed' : 'saveSuperseded']);
    expect(detail.snapshot).toMatchObject({ open: true, saving: false });
  });

  it('落库回调改写了提交结果，仍与提交那一刻的值比', async () => {
    const detail = create({ data: { ...data, name: '甲 ' } });
    const error = conflictOn('name');
    const saving = detail.save(
      result => {
        result.data['name'] = '甲';
        detail.setField('note', '改过');
        throw error;
      },
      { metadata }
    );
    await expect(saving).rejects.toBe(error);
    expect(detail.snapshot).toMatchObject({ saveFailure: { submitted: { name: '甲 ' } }, issues: [{}] });
  });

  it('之后收到成功：结局仍是 superseded，后续编辑保留', async () => {
    const detail = create();
    const saving = await startSave(detail);
    detail.setField('note', '后续编辑');
    await expect(saving.succeed()).resolves.toBe('superseded');
    expect(detail.snapshot).toMatchObject({ open: true, form: { data: { note: '后续编辑' } } });
  });
});

describe('换会话', () => {
  const switches: [string, (detail: EntityDetailController) => unknown][] = [
    ['cancel', detail => detail.cancel()],
    ['open', detail => detail.open()],
    ['close', detail => detail.close()],
    ['setData', detail => detail.form.setData({ ...data, name: '另一条' })],
    ['setMode', detail => detail.form.setMode('view')]
  ];

  it.each(switches)('%s 后不收旧失败', async (_name, act) => {
    const detail = create();
    const saving = await startSave(detail);
    act(detail);
    await saving.fail(conflictOn('name'));
    expect(detail.snapshot).toMatchObject({ issues: [], saveFailure: null, error: null, summaryVisible: false });
    expect(detail.focusIssues()).toBeNull();
  });

  it.each(switches)('%s 清掉已展示的校验错误、保存失败与摘要', async (_name, act) => {
    const detail = create({ data: { ...data, note: null } });
    detail.setField('price', '1a');
    await expect(saveEntityDetail(detail, vi.fn())).resolves.toBe('invalid');
    expect(detail.snapshot).toMatchObject({ summaryVisible: true, issues: [{}, {}] });
    act(detail);
    expect(detail.snapshot).toMatchObject({ issues: [], summaryVisible: false });

    const failed = create();
    await failSave(failed, unknownFailure);
    act(failed);
    expect(failed.snapshot).toMatchObject({ issues: [], saveFailure: null, error: null, summaryVisible: false });
  });
});

describe('摘要', () => {
  const twoInvalid: EntityFormData = { ...data, name: null, note: null };

  it('多项校验错误的提交失败出摘要；单字段一项不出', () => {
    const detail = create({ data: twoInvalid });
    detail.form.submit();
    expect(detail.snapshot).toMatchObject({ summaryVisible: true });
    expect(detail.snapshot.issues.map(issue => issue.key)).toEqual(['field:name', 'field:note']);

    const single = create({ data: { ...data, note: null } });
    single.form.submit();
    expect(single.snapshot.summaryVisible).toBe(false);
    expect(single.snapshot.issues).toHaveLength(1);
  });

  it('联合约束与表单级失败出摘要，单字段冲突不出', async () => {
    const joint = create();
    await failSave(joint, conflictOn('name', 'category'));
    expect(joint.snapshot).toMatchObject({ summaryVisible: true, issues: [{ fields: ['name', 'category'] }] });
    const unknown = create();
    await failSave(unknown, unknownFailure);
    expect(unknown.snapshot.summaryVisible).toBe(true);
    const single = create();
    await failSave(single, conflictOn('name'));
    expect(single.snapshot.summaryVisible).toBe(false);
  });

  it('停在关系页签时，只有一个字段出错也出摘要；切回表单即收起，再切走不再出现', async () => {
    const detail = create();
    const saving = await startSave(detail);
    detail.selectTab('related');
    await saving.fail(conflictOn('name'));
    expect(detail.snapshot).toMatchObject({ summaryVisible: true, issues: [{ fields: ['name'] }] });
    detail.selectTab('basic');
    expect(detail.snapshot).toMatchObject({ summaryVisible: false, issues: [{}] });
    detail.selectTab('related');
    expect(detail.snapshot.summaryVisible).toBe(false);

    const untabbed = create({ tabs: [], activeTab: 'basic' });
    await failSave(untabbed, conflictOn('name'));
    expect(untabbed.snapshot.summaryVisible, '没有页签就是停在表单上').toBe(false);
  });

  it('修到只剩一条单字段问题时收起，之后失焦多出错误也不再出现', () => {
    const detail = create({ data: twoInvalid });
    detail.form.submit();
    detail.setField('name', '乙');
    expect(detail.snapshot).toMatchObject({ summaryVisible: false, issues: [{ key: 'field:note' }] });
    detail.setField('name', '');
    detail.form.touchField('name');
    expect(detail.snapshot).toMatchObject({ summaryVisible: false, issues: [{}, {}] });
    detail.form.submit();
    expect(detail.snapshot.summaryVisible).toBe(true);
  });

  it('提交失败时没出摘要的，之后因失焦多出错误也不出；切页签前的校验不出摘要', () => {
    const detail = create({ data: { ...data, note: null } });
    detail.form.submit();
    detail.setField('name', '');
    detail.form.touchField('name');
    expect(detail.snapshot).toMatchObject({ summaryVisible: false, issues: [{}, {}] });

    const switching = create({ data: twoInvalid });
    expect(switching.validate().valid).toBe(false);
    expect(switching.snapshot).toMatchObject({ summaryVisible: false, issues: [{}, {}] });
  });

  it('摘要显示期间失焦多出的错误并入清单', () => {
    const detail = create({ data: twoInvalid });
    detail.form.submit();
    detail.setField('price', '1a');
    expect(detail.snapshot.issues).toHaveLength(2);
    detail.form.touchField('price');
    expect(detail.snapshot).toMatchObject({ summaryVisible: true });
    expect(detail.snapshot.issues.map(issue => issue.key)).toEqual(['field:name', 'field:price', 'field:note']);
  });

  it('没有写入（declined）不算提交失败：不出摘要、不移焦点', async () => {
    const detail = create();
    await expect(saveEntityDetail(detail, async () => false, { metadata })).resolves.toBe('declined');
    expect(detail.snapshot).toMatchObject({ issues: [], summaryVisible: false, saveFailure: null });
    expect(detail.focusIssues()).toBeNull();
  });
});

describe('提交失败后的焦点', () => {
  const focusRequests = (detail: EntityDetailController): string[] => {
    const requested: string[] = [];
    detail.form.subscribe((_snapshot, event) => {
      if (event.type === 'focusRequested') requested.push(event.field);
    });
    return requested;
  };

  it('单字段问题定位该字段，先切回表单页签', async () => {
    const detail = create();
    detail.selectTab('related');
    const requested = focusRequests(detail);
    await failSave(detail, conflictOn('name'));
    expect(detail.focusIssues()).toBe('field');
    expect(detail.snapshot.activeTab).toBe('basic');
    expect(requested).toEqual(['name']);
  });

  it('摘要可见时交给摘要，不切页签；没有问题时不动', async () => {
    const detail = create();
    detail.selectTab('related');
    const requested = focusRequests(detail);
    expect(detail.focusIssues()).toBeNull();
    await failSave(detail, unknownFailure);
    expect(detail.focusIssues()).toBe('summary');
    expect(detail.snapshot.activeTab).toBe('related');
    expect(requested).toEqual([]);
  });

  it('保存期间改过草稿就不移焦点，问题照常显示', async () => {
    const detail = create();
    const requested = focusRequests(detail);
    const saving = await startSave(detail);
    detail.setField('note', '改过');
    await saving.fail(conflictOn('name'));
    expect(messages(detail)).toEqual([NAME_TAKEN]);
    expect(detail.focusIssues()).toBeNull();
    expect(requested).toEqual([]);
  });

  it('当前会话没有提交失败过就不移焦点：失焦揭示的错误、换会话后的新错误都不算', async () => {
    const blurred = create({ data: { ...data, note: null } });
    blurred.form.touchField('note');
    expect(blurred.snapshot.issues).toHaveLength(1);
    expect(blurred.focusIssues()).toBeNull();

    const detail = create({ data: { ...data, note: null } });
    detail.form.submit();
    expect(detail.focusIssues()).toBe('field');
    detail.form.setData({ ...data, name: null });
    detail.form.touchField('name');
    expect(detail.snapshot.issues).toHaveLength(1);
    expect(detail.focusIssues()).toBeNull();
  });

  it('focusField：已在表单页签时不切换；只读、隐藏字段既不切页签也不定位；未知字段抛错', () => {
    const detail = create({
      fields: [...fields, { field: 'code', displayName: '编码', type: 'string', readonly: true }]
    });
    const requested = focusRequests(detail);
    const events = recordEvents(detail);
    detail.focusField('note');
    expect(events).toEqual([]);
    detail.selectTab('related');
    detail.focusField('tenant');
    detail.focusField('code');
    expect(detail.snapshot.activeTab).toBe('related');
    expect(requested).toEqual(['note']);
    expect(() => detail.focusField('missing')).toThrow(/Unknown form field/);
  });
});
