/**
 * @fileoverview 唯一值换手一致性套件的业务实体（见 `unique-handover.suite.ts`）。
 *
 * @remarks
 * 普通唯一索引上的换手由 `@aiao/rx-test` 的次序契约套件覆盖；这里只放平台要另想办法的几种唯一索引。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type { EntityType } from '@aiao/rx';
import { Entity, EntityBase, OnUpdateAction, PropertyType } from '@aiao/rx';

/** 货位：唯一索引被包裹的外键引用着，写入期间拆不得 */
@Entity({
  name: 'HandoverPlace',
  tableName: 'handover_places',
  properties: [
    { name: 'site', type: PropertyType.string },
    { name: 'slot', type: PropertyType.string }
  ],
  indexes: [{ name: 'site_slot', properties: ['site', 'slot'], unique: true }]
})
export class HandoverPlace extends EntityBase {
  /** 场地 */
  site!: string;

  /** 货位号，同一场地里不能重复 */
  slot!: string;
}

/** 包裹：按场地与货位号引用货位，货位改号时数据库让它跟着改 */
@Entity({
  name: 'HandoverParcel',
  tableName: 'handover_parcels',
  properties: [
    { name: 'label', type: PropertyType.string },
    { name: 'site', type: PropertyType.string, nullable: true },
    { name: 'slot', type: PropertyType.string, nullable: true }
  ],
  foreignKeys: [
    {
      name: 'parcel_place',
      properties: ['site', 'slot'],
      mappedEntity: 'HandoverPlace',
      mappedProperties: ['site', 'slot'],
      onUpdate: OnUpdateAction.CASCADE
    }
  ]
})
export class HandoverParcel extends EntityBase {
  /** 名称，认得出是哪一件 */
  label!: string;

  /** 场地 */
  site!: string | null;

  /** 货位号 */
  slot!: string | null;
}

/** 取件单：同样引用货位，但有单子挂着的货位不让改号，要先摘下来 */
@Entity({
  name: 'HandoverClaim',
  tableName: 'handover_claims',
  properties: [
    { name: 'label', type: PropertyType.string },
    { name: 'site', type: PropertyType.string, nullable: true },
    { name: 'slot', type: PropertyType.string, nullable: true }
  ],
  foreignKeys: [
    {
      name: 'claim_place',
      properties: ['site', 'slot'],
      mappedEntity: 'HandoverPlace',
      mappedProperties: ['site', 'slot'],
      onUpdate: OnUpdateAction.RESTRICT
    }
  ]
})
export class HandoverClaim extends EntityBase {
  /** 名称，认得出是哪一张 */
  label!: string;

  /** 场地 */
  site!: string | null;

  /** 货位号 */
  slot!: string | null;
}

/** 工牌：唯一性落在表达式索引上 */
@Entity({
  name: 'HandoverBadge',
  tableName: 'handover_badges',
  properties: [{ name: 'ext', type: PropertyType.json }],
  indexes: [
    {
      name: 'ext_code',
      unique: true,
      expression: { kind: 'jsonScalar', property: 'ext', key: 'code', dataType: 'string' }
    }
  ]
})
export class HandoverBadge extends EntityBase {
  /** 编号放在 `code` 里 */
  ext!: { readonly code: string };
}

/** 票：唯一性落在生成列上 */
@Entity({
  name: 'HandoverTicket',
  tableName: 'handover_tickets',
  properties: [{ name: 'ext', type: PropertyType.json }],
  generatedColumns: [
    { name: 'code_text', expression: { kind: 'jsonScalar', property: 'ext', key: 'code', dataType: 'string' } }
  ],
  indexes: [{ name: 'ticket_code', properties: ['code_text'], unique: true }]
})
export class HandoverTicket extends EntityBase {
  /** 编号放在 `code` 里 */
  ext!: { readonly code: string };
}

/** 序列号：列是普通列，唯一索引写明了 `method` */
@Entity({
  name: 'HandoverSerial',
  tableName: 'handover_serials',
  properties: [{ name: 'serial', type: PropertyType.string }],
  indexes: [{ name: 'serial_method', properties: ['serial'], unique: true, method: 'btree' }]
})
export class HandoverSerial extends EntityBase {
  /** 序列号 */
  serial!: string;
}

/**
 * 唯一值换手套件要求调用点注册的全部业务实体。
 *
 * @public
 */
export const WORKING_TREE_HANDOVER_ENTITIES: readonly EntityType[] = [
  HandoverPlace,
  HandoverParcel,
  HandoverClaim,
  HandoverBadge,
  HandoverTicket,
  HandoverSerial
];
