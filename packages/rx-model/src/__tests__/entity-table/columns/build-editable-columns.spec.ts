// @vitest-environment happy-dom

import type { EntityMetadata } from '@aiao/rx';
import { AiaoRxGrantSnapshot, PropertyType, RelationKind } from '@aiao/rx';
import type { StylePropertyFunctionArg } from '@visactor/vtable/es/ts-types/index.js';
import { describe, expect, it, vi } from 'vitest';
import {
  buildEditableColumns,
  normalizeKVSchemaEntryType
} from '../../../entity-table/columns/build-editable-columns.js';
import { EnumEditor } from '../../../entity-table/editors/enum-editor.js';
import { KeyValueEditor } from '../../../entity-table/editors/key-value-editor.js';
import { RelationEditor } from '../../../entity-table/editors/relation-editor.js';

function makeMeta(overrides: Partial<EntityMetadata> = {}): EntityMetadata {
  return {
    name: 'Test',
    namespace: 'public',
    displayName: 'Test',
    tableName: 'test',
    repository: 'Repository',
    extends: [],
    properties: [],
    computedProperties: [],
    relations: [],
    indexes: [],
    propertyMap: new Map(),
    computedPropertyMap: new Map(),
    relationMap: new Map(),
    foreignKeyRelationMap: new Map(),
    foreignKeyRelations: [],
    foreignKeyNames: [],
    foreignKeyColumnNames: [],
    columnNameToPropertyName: new Map(),
    indexMap: new Map(),
    defaultValueProperties: [],
    isForeignKey: () => false,
    ...overrides
  } as EntityMetadata;
}

function makeArgs(record: Record<string, unknown>): StylePropertyFunctionArg {
  return {
    col: 1,
    row: 1,
    table: { getRecordByCell: vi.fn().mockReturnValue(record), measureText: vi.fn().mockReturnValue({ width: 36 }) }
  } as unknown as StylePropertyFunctionArg;
}

describe('normalizeKVSchemaEntryType', () => {
  it('maps uuid and enum to string-compatible editors', () => {
    expect(normalizeKVSchemaEntryType(PropertyType.uuid)).toBe('string');
    expect(normalizeKVSchemaEntryType(PropertyType.enum)).toBe('string');
  });

  it('preserves primitive scalar editor types', () => {
    expect(normalizeKVSchemaEntryType(PropertyType.string)).toBe('string');
    expect(normalizeKVSchemaEntryType(PropertyType.number)).toBe('number');
    expect(normalizeKVSchemaEntryType(PropertyType.integer)).toBe('integer');
    expect(normalizeKVSchemaEntryType(PropertyType.boolean)).toBe('boolean');
    expect(normalizeKVSchemaEntryType(PropertyType.date)).toBe('date');
  });

  it('drops unsupported nested schema types instead of casting unsafely', () => {
    expect(normalizeKVSchemaEntryType(PropertyType.json)).toBeUndefined();
    expect(normalizeKVSchemaEntryType(PropertyType.keyValue)).toBeUndefined();
    expect(normalizeKVSchemaEntryType(PropertyType.stringArray)).toBeUndefined();
    expect(normalizeKVSchemaEntryType(PropertyType.numberArray)).toBeUndefined();
  });
});

describe('buildEditableColumns', () => {
  it('starts with the ID column', () => {
    const columns = buildEditableColumns(makeMeta());
    expect(columns[0]).toMatchObject({ field: 'id', title: 'ID', width: 260, sort: true });
  });

  it('builds property columns in propertyMap order with display names', () => {
    const meta = makeMeta({
      propertyMap: new Map([
        ['name', { name: 'name', columnName: 'name', type: PropertyType.string, displayName: '名称' }],
        ['age', { name: 'age', columnName: 'age', type: PropertyType.integer, displayName: '年龄' }]
      ])
    });
    const columns = buildEditableColumns(meta);
    const fields = columns.map(c => c.field);
    expect(fields[1]).toBe('name');
    expect(fields[2]).toBe('age');
    expect(columns[1].title).toBe('名称');
    expect(columns[2].title).toBe('年龄');
  });

  it('skips id / createdAt / updatedAt / createdBy / updatedBy system fields', () => {
    const meta = makeMeta({
      propertyMap: new Map([
        ['id', { name: 'id', columnName: 'id', type: PropertyType.uuid }],
        ['createdAt', { name: 'createdAt', columnName: 'createdAt', type: PropertyType.date }],
        ['updatedAt', { name: 'updatedAt', columnName: 'updatedAt', type: PropertyType.date }],
        ['createdBy', { name: 'createdBy', columnName: 'createdBy', type: PropertyType.uuid }],
        ['updatedBy', { name: 'updatedBy', columnName: 'updatedBy', type: PropertyType.uuid }],
        ['visible', { name: 'visible', columnName: 'visible', type: PropertyType.string }]
      ])
    });
    const columns = buildEditableColumns(meta);
    expect(columns.map(c => c.field)).toEqual(['id', 'visible', 'createdAt', 'updatedAt', 'actions']);
  });

  it('marks property-level readonly columns as non-editable', () => {
    const meta = makeMeta({
      propertyMap: new Map([
        ['locked', { name: 'locked', columnName: 'locked', type: PropertyType.string, readonly: true }]
      ])
    });
    const columns = buildEditableColumns(meta);
    const col = columns[1] as Record<string, unknown>;
    expect(col['editor']).toBeUndefined();
  });

  it('实体级权限不覆盖字段级只读：可编辑实体里 readonly 字段仍不可编辑（US-027 AC#14）', () => {
    const meta = makeMeta({
      permissions: { create: 'both', update: 'both', delete: 'system' },
      propertyMap: new Map([
        ['locked', { name: 'locked', columnName: 'locked', type: PropertyType.string, readonly: true }],
        ['title', { name: 'title', columnName: 'title', type: PropertyType.string }]
      ])
    });
    const columns = buildEditableColumns(meta) as Record<string, unknown>[];
    const byField = (field: string) => columns.find(column => column['field'] === field);
    const titleEditor = byField('title')?.['editor'] as (args: StylePropertyFunctionArg) => unknown;

    expect(byField('locked')?.['editor']).toBeUndefined();
    expect(titleEditor(makeArgs({ id: '1' }))).toBeDefined();
  });

  it('passes enum values into the enum editor column', () => {
    const meta = makeMeta({
      propertyMap: new Map([
        ['status', { name: 'status', columnName: 'status', type: PropertyType.enum, enum: ['a', 'b'] }]
      ])
    });
    const columns = buildEditableColumns(meta);
    const col = columns[1] as Record<string, unknown>;
    const editorFn = col['editor'] as (a: StylePropertyFunctionArg) => unknown;
    const inst = editorFn(makeArgs({})) as { editorType?: string; getValue?: () => string };
    expect(inst).toBeInstanceOf(EnumEditor);
    expect(inst.editorType).toBe('enum-editor');
  });

  it('uses enum options labels as cell display text', () => {
    const meta = makeMeta({
      propertyMap: new Map([
        [
          'status',
          {
            name: 'status',
            columnName: 'status',
            type: PropertyType.enum,
            enum: ['draft', 'archived'],
            options: { draft: { label: '草稿' }, archived: { label: '归档', disabled: true } }
          }
        ]
      ])
    });
    const columns = buildEditableColumns(meta);
    const col = columns[1] as Record<string, unknown>;
    const fn = col['fieldFormat'] as (r: Record<string, unknown>) => string;
    expect(fn({ status: 'draft' })).toBe('草稿');
    expect(fn({ status: 'archived' })).toBe('归档');
    expect(fn({ status: 'unknown' })).toBe('unknown');
  });

  it('uses a MultiSelectEditor for stringArray with enum', () => {
    const meta = makeMeta({
      propertyMap: new Map([
        ['labels', { name: 'labels', columnName: 'labels', type: PropertyType.stringArray, enum: ['a', 'b'] }]
      ])
    });
    const columns = buildEditableColumns(meta);
    const col = columns[1] as Record<string, unknown>;
    const editorFn = col['editor'] as (a: StylePropertyFunctionArg) => unknown;
    const inst = editorFn(makeArgs({})) as { editorType?: string };
    expect(inst?.editorType).toBe('multiselect-editor');
  });

  it('passes format through for color columns', () => {
    const meta = makeMeta({
      propertyMap: new Map([
        [
          'accent',
          {
            name: 'accent',
            columnName: 'accent',
            type: PropertyType.string,
            format: { kind: 'color', colorSpace: 'hex' }
          }
        ]
      ])
    });
    const columns = buildEditableColumns(meta);
    const col = columns[1] as Record<string, unknown>;
    const editorFn = col['editor'] as (a: StylePropertyFunctionArg) => unknown;
    const inst = editorFn(makeArgs({})) as { editorType?: string };
    expect(inst?.editorType).toBe('color-editor');
  });

  it('builds a KeyValueEditor with the schema derived from keyValue properties', () => {
    const meta = makeMeta({
      propertyMap: new Map([
        [
          'profile',
          {
            name: 'profile',
            columnName: 'profile',
            type: PropertyType.keyValue,
            properties: [
              { name: 'age', type: PropertyType.integer, displayName: '年龄', required: true, nullable: false },
              { name: 'nick', type: PropertyType.string, displayName: '昵称' }
            ]
          }
        ]
      ])
    });
    const columns = buildEditableColumns(meta);
    const col = columns[1] as Record<string, unknown>;
    const editorFn = col['editor'] as (a: StylePropertyFunctionArg) => unknown;
    const inst = editorFn(makeArgs({})) as { editorType?: string };
    expect(inst).toBeInstanceOf(KeyValueEditor);
    expect(inst.editorType).toBe('key-value-editor');
  });

  it('appends computed property columns after regular properties', () => {
    const meta = makeMeta({
      propertyMap: new Map([['name', { name: 'name', columnName: 'name', type: PropertyType.string }]]),
      computedPropertyMap: new Map([
        ['fullName', { name: 'fullName', columnName: 'fullName', type: PropertyType.string, displayName: '全名' }]
      ])
    });
    const columns = buildEditableColumns(meta);
    const computedCol = columns[2] as Record<string, unknown>;
    expect(computedCol['field']).toBe('fullName');
    expect(computedCol['title']).toBe('全名');
    expect(computedCol['_propertyType']).toBe('computed');
    expect(computedCol['editor']).toBeUndefined();
  });

  it('maps oneToOne and manyToOne relations into searchable columns', () => {
    const meta = makeMeta({
      foreignKeyRelationMap: new Map([
        [
          'profile',
          {
            name: 'profile',
            kind: RelationKind.ONE_TO_ONE,
            mappedEntity: 'Profile',
            mappedNamespace: 'public',
            mappedProperty: 'todo',
            columnName: 'profile_id',
            displayName: '档案',
            nullable: true
          }
        ],
        [
          'owner',
          {
            name: 'owner',
            kind: RelationKind.MANY_TO_ONE,
            mappedEntity: 'User',
            mappedNamespace: 'public',
            columnName: 'owner_id',
            mappedProperty: 'todo',
            displayName: '拥有者',
            nullable: false
          }
        ]
      ])
    });
    const columns = buildEditableColumns(meta);
    const relationCols = columns.slice(1, 3) as Record<string, unknown>[];

    expect(relationCols[0]['field']).toBe('profile');
    expect(relationCols[0]['title']).toBe('档案');
    expect(relationCols[0]['_propertyType']).toBe('oneToOne');
    expect(relationCols[1]['_propertyType']).toBe('manyToOne');

    const editorFn = relationCols[1]['editor'] as (a: StylePropertyFunctionArg) => unknown;
    expect(editorFn(makeArgs({}))).toBeInstanceOf(RelationEditor);
    expect(editorFn(makeArgs({ _readonly: true }))).toBeUndefined();
  });

  it('passes the relation nullable flag into the editor', () => {
    const meta = makeMeta({
      foreignKeyRelationMap: new Map([
        [
          'profile',
          {
            name: 'profile',
            kind: RelationKind.ONE_TO_ONE,
            mappedEntity: 'Profile',
            mappedNamespace: 'public',
            mappedProperty: 'todo',
            columnName: 'profile_id',
            displayName: '档案',
            nullable: true
          }
        ]
      ])
    });
    const columns = buildEditableColumns(meta);
    const editorFn = (columns[1] as Record<string, unknown>)['editor'] as (a: StylePropertyFunctionArg) => unknown;
    const relEditor = editorFn(makeArgs({})) as RelationEditor;

    const container = document.createElement('div');
    container.tabIndex = 0;
    document.body.appendChild(container);
    relEditor.onStart({
      col: 1,
      row: 1,
      value: 'p1',
      container,
      table: null,
      endEdit: vi.fn(),
      referencePosition: { rect: { left: 0, top: 0, width: 120, height: 24 } }
    } as never);

    expect(document.body.textContent).toContain('(空)');

    relEditor.onEnd();
  });

  it('invokes the relatedItemsProviderFactory for each relation', () => {
    const providerFactory = vi.fn().mockReturnValue(undefined);
    const meta = makeMeta({
      foreignKeyRelationMap: new Map([
        [
          'owner',
          {
            name: 'owner',
            kind: RelationKind.MANY_TO_ONE,
            mappedEntity: 'User',
            mappedNamespace: 'public',
            columnName: 'owner_id',
            mappedProperty: 'todo',
            displayName: '拥有者',
            nullable: false
          }
        ]
      ])
    });
    buildEditableColumns(meta, { relatedItemsProviderFactory: providerFactory });

    expect(providerFactory).toHaveBeenCalledWith('owner', 'User');
  });

  it('passes the provider into the relation column fieldFormat', () => {
    const provider = vi.fn().mockReturnValue([
      { id: 'u1', displayName: 'Alice' },
      { id: 'u2', displayName: 'Bob' }
    ]);
    const providerFactory = vi.fn().mockReturnValue(provider);
    const meta = makeMeta({
      foreignKeyRelationMap: new Map([
        [
          'owner',
          {
            name: 'owner',
            kind: RelationKind.MANY_TO_ONE,
            mappedEntity: 'User',
            mappedNamespace: 'public',
            columnName: 'owner_id',
            mappedProperty: 'todo',
            displayName: '拥有者',
            nullable: false
          }
        ]
      ])
    });
    const columns = buildEditableColumns(meta, { relatedItemsProviderFactory: providerFactory });
    const fmt = (columns[1] as Record<string, unknown>)['fieldFormat'] as (r: Record<string, unknown>) => string;

    expect(fmt({ owner: 'u1' })).toBe('Alice');
    expect(provider).toHaveBeenCalled();
    provider.mockReturnValue([]);
    expect(fmt({ owner: 'missing' })).toBe('missing');
    expect(fmt({ owner: null })).toBe('');
  });

  it('appends createdAt / updatedAt columns with date formatting', () => {
    const columns = buildEditableColumns(makeMeta());
    const createdAt = columns[1] as Record<string, unknown>;
    const updatedAt = columns[2] as Record<string, unknown>;

    expect(createdAt['field']).toBe('createdAt');
    expect(createdAt['title']).toBe('创建时间');
    expect(updatedAt['title']).toBe('更新时间');

    const fmt = createdAt['fieldFormat'] as (r: Record<string, unknown>) => string;
    const d = new Date('2024-01-15T10:30:00');
    expect(fmt({ createdAt: d })).toBe(d.toLocaleString());
    expect(fmt({ createdAt: null })).toBe('');
  });

  it('appends the actions column last', () => {
    const columns = buildEditableColumns(makeMeta());
    expect(columns.at(-1)?.field).toBe('actions');
    expect(columns.at(-1)?.title).toBe('操作');
  });

  it('honors custom titles and labels', () => {
    const meta = makeMeta({
      propertyMap: new Map([['name', { name: 'name', columnName: 'name', type: PropertyType.string }]])
    });
    const columns = buildEditableColumns(meta, {
      actionsTitle: 'Actions',
      deleteLabel: 'Delete',
      viewLabel: 'View',
      createdAtTitle: 'Created',
      updatedAtTitle: 'Updated'
    });

    const fields = columns.map(c => c.field);
    const createdAtIdx = fields.indexOf('createdAt');
    expect(columns[createdAtIdx]?.title).toBe('Created');
    expect(columns[createdAtIdx + 1]?.title).toBe('Updated');

    const actions = columns.at(-1) as Record<string, unknown>;
    expect(actions['title']).toBe('Actions');
    expect(actions['width']).toBe('auto');

    const iconFn = actions['icon'] as (a: StylePropertyFunctionArg) => unknown[];
    const icons = iconFn(makeArgs({ id: '1' }));
    expect(icons.length).toBeGreaterThanOrEqual(3); // 查看 + 删除
  });

  it.each([
    ['未声明 permissions', undefined, ['view-action', 'delete-action', 'delete-action']],
    [
      'update: system（行只读、仍可删）',
      { create: 'both', update: 'system', delete: 'both' },
      ['view-action', 'delete-action', 'delete-action']
    ],
    ['delete: system（不出删除）', { create: 'both', update: 'both', delete: 'system' }, ['view-action']]
  ] as const)('删除图标按实体的 delete 权限派生：%s（US-027）', (_label, permissions, expected) => {
    const columns = buildEditableColumns(makeMeta({ permissions }));
    const iconFn = (columns.at(-1) as Record<string, unknown>)['icon'] as (a: StylePropertyFunctionArg) => unknown[];
    const names = (iconFn(makeArgs({ id: '1', _readonly: true })) as Array<{ name?: string }>).map(i => i.name);
    expect(names).toEqual(expected);
  });

  describe('规则形式的删除按行与授权快照派生（US-029）', () => {
    const meta = makeMeta({
      access: { scope: { property: 'tenantId', prefix: 'tenant:' } },
      permissions: { create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } }
    });
    const grants = AiaoRxGrantSnapshot.known(
      [{ scope: 'tenant:a', permissions: ['read', 'edit'] }],
      'app',
      new Date(0)
    );
    const iconNames = (columns: ReturnType<typeof buildEditableColumns>, record: Record<string, unknown>) => {
      const iconFn = (columns.at(-1) as Record<string, unknown>)['icon'] as (a: StylePropertyFunctionArg) => unknown[];
      return (iconFn(makeArgs(record)) as Array<{ name?: string }>).map(i => i.name);
    };

    it('a 的行出删除，b 的行只剩查看', () => {
      const columns = buildEditableColumns(meta, { grants });

      expect(iconNames(columns, { id: '1', tenantId: 'a' })).toEqual(['view-action', 'delete-action', 'delete-action']);
      expect(iconNames(columns, { id: '2', tenantId: 'b' })).toEqual(['view-action']);
    });

    it('没传快照：规则形式的行一律不出删除', () => {
      expect(iconNames(buildEditableColumns(meta), { id: '1', tenantId: 'a' })).toEqual(['view-action']);
    });

    it('库级作用域（US-039）：每一行都按本库的作用域键判，与行上的字段无关', () => {
      const databaseScoped = makeMeta({
        access: { scope: 'database' },
        permissions: { create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } }
      });
      const team = AiaoRxGrantSnapshot.known([{ scope: 'team:t1', permissions: ['read', 'edit'] }], 'app', new Date(0));

      expect(
        iconNames(buildEditableColumns(databaseScoped, { grants: team, databaseScope: 'team:t1' }), { id: '1' })
      ).toEqual(['view-action', 'delete-action', 'delete-action']);
      expect(
        iconNames(buildEditableColumns(databaseScoped, { grants: team, databaseScope: 'team:t2' }), { id: '1' })
      ).toEqual(['view-action']);
    });
  });

  it('只读实例（只读检出位，US-313）：属性列与外键列都不可编辑，操作列只剩查看', () => {
    const meta = makeMeta({
      propertyMap: new Map([['title', { name: 'title', columnName: 'title', type: PropertyType.string }]]),
      foreignKeyRelationMap: new Map([
        [
          'ownerId',
          { name: 'owner', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Owner', displayName: 'Owner' } as never
        ]
      ])
    });
    const columns = buildEditableColumns(meta, { readOnly: true }) as Record<string, unknown>[];
    const byField = (field: string) => columns.find(column => column['field'] === field);

    expect(byField('title')?.['editor']).toBeUndefined();
    expect(byField('ownerId')?.['editor']).toBeUndefined();
    const iconFn = byField('actions')?.['icon'] as (a: StylePropertyFunctionArg) => unknown[];
    const names = (iconFn(makeArgs({ id: '1', _readonly: true })) as Array<{ name?: string }>).map(i => i.name);
    expect(names).toEqual(['view-action']);
  });

  it('外部只读（US-542）：本可编辑的属性列与外键列另带宿主只读标记，只读实例与本就只读的列不带', () => {
    const meta = makeMeta({
      propertyMap: new Map([
        ['title', { name: 'title', columnName: 'title', type: PropertyType.string }],
        ['code', { name: 'code', columnName: 'code', type: PropertyType.string, readonly: true } as never]
      ]),
      foreignKeyRelationMap: new Map([
        [
          'ownerId',
          { name: 'owner', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Owner', displayName: 'Owner' } as never
        ]
      ])
    });
    const hostMarks = (options: { readOnly?: boolean; hostReadOnly?: boolean }) =>
      Object.fromEntries(
        (buildEditableColumns(meta, options) as Record<string, unknown>[])
          .filter(column => ['title', 'code', 'ownerId'].includes(String(column['field'])))
          .map(column => [column['field'], column['_hostReadonly'] === true])
      );

    expect(hostMarks({ hostReadOnly: true })).toEqual({ title: true, code: false, ownerId: true });
    expect(hostMarks({ readOnly: true })).toEqual({ title: false, code: false, ownerId: false });
    expect(hostMarks({ readOnly: true, hostReadOnly: true })).toEqual({ title: false, code: false, ownerId: false });
  });

  it('透传操作列最大宽度，不设置最小宽度', () => {
    const columns = buildEditableColumns(makeMeta(), { actionsMaxWidth: 180 });
    const actions = columns.at(-1)!;
    expect(actions.width).toBe('auto');
    expect(actions.maxWidth).toBe(180);
    expect(actions.minWidth).toBeUndefined();
  });

  it('关闭查看按钮后仍按剩余操作内容自动计算列宽', () => {
    const columns = buildEditableColumns(makeMeta(), { viewLabel: '' });
    const actions = columns.at(-1) as Record<string, unknown>;
    expect(actions['width']).toBe('auto');

    const iconFn = actions['icon'] as (a: StylePropertyFunctionArg) => unknown[];
    expect(iconFn(makeArgs({ id: '1' }))).toHaveLength(2); // 仅删除
  });
});
