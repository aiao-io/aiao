/**
 * @fileoverview 列比对的共用部分（US-045）：声明了哪些列、指纹要另外带哪些、报错写什么。
 */
import { describe, expect, it } from 'vitest';
import { AiaoRxColumnDriftError } from '../../AiaoRxError.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { PropertyType, RelationKind } from '../../entity/metadata-options.interface.js';
import { getEntityMetadata } from '../../rx-utils.js';
import { assertEntityColumns, declaredColumnNames, inheritedColumnNames } from '../../system/column-drift.js';
import { WorktreeTableSet } from '../../system/worktree-table-set.js';

@Entity({ name: 'DriftFolder', namespace: 'drift', properties: [{ name: 'label', type: PropertyType.string }] })
class DriftFolder extends EntityBase {}

@Entity({
  name: 'DriftNote',
  namespace: 'drift',
  properties: [{ name: 'dueAt', columnName: 'due_at', type: PropertyType.date, nullable: true }],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'DriftFolder',
      mappedProperty: 'notes',
      columnName: 'folder_id',
      nullable: true
    }
  ]
})
class DriftNote extends EntityBase {}

@Entity({
  name: 'DriftOwned',
  abstract: true,
  properties: [{ name: 'owner', columnName: 'owner_id', type: PropertyType.string }]
})
class DriftOwned extends EntityBase {}

@Entity({ name: 'DriftTask', namespace: 'drift', properties: [{ name: 'done', type: PropertyType.boolean }] })
class DriftTask extends DriftOwned {}

const note = getEntityMetadata(DriftNote);
const folder = getEntityMetadata(DriftFolder);
const statements = {
  add: (_: unknown, column: string) => [`ADD ${column}`, `INDEX ${column}`],
  drop: (_: unknown, column: string) => [`DROP ${column}`]
};

describe('列比对（US-045）', () => {
  it('声明的列取物理名：属性在前、外键在后，基类的也算', () => {
    expect(declaredColumnNames(note).slice(-2)).toEqual(['due_at', 'folder_id']);
    expect(declaredColumnNames(note)).toEqual(expect.arrayContaining(['id', 'createdAt', 'updatedBy']));
    expect(declaredColumnNames(getEntityMetadata(DriftTask))).toEqual(expect.arrayContaining(['owner_id', 'done']));
  });

  it('只继承 EntityBase 的没有另外要带的列；有别的基类时带上它的列', () => {
    expect(inheritedColumnNames(note)).toBeUndefined();
    expect(inheritedColumnNames(folder)).toBeUndefined();
    expect(inheritedColumnNames(getEntityMetadata(DriftTask))).toEqual(['owner_id']);
  });

  it('表集指纹随基类的字段变化', () => {
    const child = (level: boolean) => {
      @Entity({
        name: 'DriftBase',
        abstract: true,
        properties: level ? [{ name: 'level', type: PropertyType.string }] : []
      })
      class DriftBase extends EntityBase {}
      @Entity({ name: 'DriftChild', properties: [{ name: 'title', type: PropertyType.string }] })
      class DriftChild extends DriftBase {}
      return WorktreeTableSet.schemaFingerprintOf([DriftChild]);
    };
    expect(child(true)).not.toBe(child(false));
  });

  it('都对得上时不抛', () => {
    expect(() => assertEntityColumns([{ metadata: note, missing: [], extra: [] }], statements)).not.toThrow();
  });

  it('一次列出全部实体与列，带上可以放进迁移的语句', () => {
    const check = () =>
      assertEntityColumns(
        [
          { metadata: note, missing: ['due_at', 'folder_id'], extra: [] },
          { metadata: getEntityMetadata(DriftTask), missing: [], extra: [] },
          { metadata: folder, missing: [], extra: ['legacy'] }
        ],
        statements
      );

    expect(check).toThrow(AiaoRxColumnDriftError);
    try {
      check();
    } catch (error) {
      const { drifts, message } = error as AiaoRxColumnDriftError;
      expect(drifts).toEqual([
        {
          entity: 'DriftNote',
          namespace: 'drift',
          tableName: note.tableName,
          missing: [
            { column: 'due_at', statements: ['ADD due_at', 'INDEX due_at'] },
            { column: 'folder_id', statements: ['ADD folder_id', 'INDEX folder_id'] }
          ],
          extra: []
        },
        {
          entity: 'DriftFolder',
          namespace: 'drift',
          tableName: folder.tableName,
          missing: [],
          extra: [{ column: 'legacy', statements: ['DROP legacy'] }]
        }
      ]);
      expect(message).toContain('- drift/DriftNote: missing column "due_at"\n    ADD due_at\n    INDEX due_at');
      expect(message).toContain(
        '- drift/DriftFolder: undeclared column "legacy" is NOT NULL without a default\n    DROP legacy'
      );
    }
  });
});
