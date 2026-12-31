/**
 * @fileoverview 按业务编号引用的表：退回上级的编号，会带动、清空或者拦在下级上。几个用例文件共用的表与设备。
 *
 * @remarks
 * 列名都一样：`site` 与 `slot` 合起来是一行的编号，`upper` 是它在同一个 `site` 里挂在谁下面。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityForeignKeyMetadataOptions,
  type EntityType,
  getEntityMetadata,
  type LocalAiaoRxAdapter,
  OnDeleteAction,
  OnUpdateAction,
  PropertyType,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom, type Observable } from 'rxjs';
import { expect } from 'vitest';
import {
  type LocalDatabase,
  type ReferenceServer,
  REMOTE,
  type Row,
  ServerRemote
} from './reference-server-fixture.js';

const TEXT = PropertyType.string;
const LABEL = { name: 'label', type: TEXT } as const;
const SITE = { name: 'site', type: TEXT, nullable: true } as const;
const SLOT = { name: 'slot', type: TEXT, nullable: true } as const;
const UPPER = { name: 'upper', type: TEXT, nullable: true } as const;

const FOLLOWS = { onUpdate: OnUpdateAction.CASCADE, onDelete: OnDeleteAction.CASCADE } as const;

/** 按编号挂在货位下面 */
const underPlace = (name: Uncapitalize<string>, actions: object): EntityForeignKeyMetadataOptions => ({
  name,
  properties: ['site', 'slot'],
  mappedEntity: 'Place',
  mappedProperties: ['site', 'slot'],
  ...actions
});

@Entity({
  name: 'Place',
  tableName: 'Place',
  properties: [LABEL, { name: 'site', type: TEXT }, { name: 'slot', type: TEXT }],
  indexes: [{ name: 'place_site_slot', properties: ['site', 'slot'], unique: true }]
})
export class Place extends EntityBase {}

/** 跟着货位改号；下面还挂着标签与签条 */
@Entity({
  name: 'Parcel',
  tableName: 'Parcel',
  properties: [LABEL, SITE, SLOT],
  indexes: [{ name: 'parcel_site_slot_label', properties: ['site', 'slot', 'label'], unique: true }],
  foreignKeys: [underPlace('parcel_place', FOLLOWS)]
})
export class Parcel extends EntityBase {}

/** 按编号挂在包裹下面 */
const underParcel = (name: Uncapitalize<string>, actions: object): EntityForeignKeyMetadataOptions => ({
  name,
  properties: ['site', 'slot', 'label'],
  mappedEntity: 'Parcel',
  mappedProperties: ['site', 'slot', 'label'],
  ...actions
});

/** 跟着包裹改号：货位改号时是第二级 */
@Entity({
  name: 'Tag',
  tableName: 'Tag',
  properties: [LABEL, SITE, SLOT],
  foreignKeys: [underParcel('tag_parcel', FOLLOWS)]
})
export class Tag extends EntityBase {}

/** 不跟着包裹改号 */
@Entity({
  name: 'Seal',
  tableName: 'Seal',
  properties: [LABEL, SITE, SLOT],
  foreignKeys: [underParcel('seal_parcel', {})]
})
export class Seal extends EntityBase {}

/** 货位改号或删掉时清空 */
@Entity({
  name: 'Slip',
  tableName: 'Slip',
  properties: [LABEL, SITE, SLOT],
  foreignKeys: [underPlace('slip_place', { onUpdate: OnUpdateAction.SET_NULL, onDelete: OnDeleteAction.SET_NULL })]
})
export class Slip extends EntityBase {}

/** 跟着货位改号，但不记变更日志 */
@Entity({
  name: 'Memo',
  tableName: 'Memo',
  log: false,
  properties: [LABEL, SITE, SLOT],
  foreignKeys: [underPlace('memo_place', FOLLOWS)]
})
export class Memo extends EntityBase {}

/** 没写动作：还挂着它时，货位不许改号，也不许删 */
@Entity({
  name: 'Ticket',
  tableName: 'Ticket',
  properties: [LABEL, SITE, SLOT],
  foreignKeys: [underPlace('ticket_place', {})]
})
export class Ticket extends EntityBase {}

/** 还挂着它时，货位不许改号；PostgreSQL 不等到提交，当场就拦 */
@Entity({
  name: 'Bolt',
  tableName: 'Bolt',
  properties: [LABEL, SITE, SLOT],
  foreignKeys: [underPlace('bolt_place', { onUpdate: OnUpdateAction.RESTRICT })]
})
export class Bolt extends EntityBase {}

/** 一棵树：上级在同一张表里 */
@Entity({
  name: 'Node',
  tableName: 'Node',
  properties: [LABEL, SITE, SLOT, UPPER],
  indexes: [{ name: 'node_site_slot', properties: ['site', 'slot'], unique: true }],
  foreignKeys: [
    {
      ...FOLLOWS,
      name: 'node_upper',
      properties: ['site', 'upper'],
      mappedEntity: 'Node',
      mappedProperties: ['site', 'slot']
    }
  ]
})
export class Node extends EntityBase {}

@Entity({
  name: 'Tenant',
  tableName: 'Tenant',
  properties: [LABEL, SITE],
  indexes: [{ name: 'tenant_site', properties: ['site'], unique: true }]
})
export class Tenant extends EntityBase {}

/** 跟着租户改号，同时按编号挂在另一张表下面 */
const inTenantUnder = (
  tenant: Uncapitalize<string>,
  name: Uncapitalize<string>,
  upper: 'Dept' | 'Emp'
): EntityForeignKeyMetadataOptions[] => [
  { ...FOLLOWS, name: tenant, properties: ['site'], mappedEntity: 'Tenant', mappedProperties: ['site'] },
  {
    ...FOLLOWS,
    name,
    properties: ['site', 'upper'],
    mappedEntity: upper,
    mappedProperties: ['site', 'slot']
  }
];

/** 部门与员工互相引用：部门的 `upper` 是主管，员工的 `upper` 是所在部门 */
@Entity({
  name: 'Dept',
  tableName: 'Dept',
  properties: [LABEL, SITE, SLOT, UPPER],
  indexes: [{ name: 'dept_site_slot', properties: ['site', 'slot'], unique: true }],
  foreignKeys: inTenantUnder('dept_tenant', 'dept_upper', 'Emp')
})
export class Dept extends EntityBase {}

@Entity({
  name: 'Emp',
  tableName: 'Emp',
  properties: [LABEL, SITE, SLOT, UPPER],
  indexes: [{ name: 'emp_site_slot', properties: ['site', 'slot'], unique: true }],
  foreignKeys: inTenantUnder('emp_tenant', 'emp_upper', 'Dept')
})
export class Emp extends EntityBase {}

const NUMBERED = 'label text, site text, slot text';
const TREE = `${NUMBERED}, upper text, UNIQUE (site, slot)`;
const FOLLOWS_SQL = 'ON UPDATE CASCADE ON DELETE CASCADE';
const underPlaceSql = (actions: string): string =>
  `${NUMBERED}, FOREIGN KEY (site, slot) REFERENCES public."Place"(site, slot) ${actions}`;
const underParcelSql = (actions: string): string =>
  `${NUMBERED}, FOREIGN KEY (site, slot, label) REFERENCES public."Parcel"(site, slot, label) ${actions}`;
const inTenantSql = `${TREE}, FOREIGN KEY (site) REFERENCES public."Tenant"(site) ${FOLLOWS_SQL}`;

const SERVER_COLUMNS = {
  Place: `${NUMBERED}, UNIQUE (site, slot)`,
  Parcel: `${underPlaceSql(FOLLOWS_SQL)}, UNIQUE (site, slot, label)`,
  Tag: underParcelSql(FOLLOWS_SQL),
  Seal: underParcelSql(''),
  Slip: underPlaceSql('ON UPDATE SET NULL ON DELETE SET NULL'),
  Memo: underPlaceSql(FOLLOWS_SQL),
  Ticket: underPlaceSql(''),
  Bolt: underPlaceSql('ON UPDATE RESTRICT'),
  Node: `${TREE}, FOREIGN KEY (site, upper) REFERENCES public."Node"(site, slot) ${FOLLOWS_SQL}`,
  Tenant: 'label text, site text UNIQUE',
  Dept: inTenantSql,
  Emp: inTenantSql
} as const;

/** 一张表的名字 */
export type Name = keyof typeof SERVER_COLUMNS;

const nameOf = (entity: EntityType): Name => getEntityMetadata(entity).name as Name;

/**
 * 远端要建的表
 *
 * @param classes - 被引用的在前
 */
export const serverTablesOf = (classes: readonly EntityType[]) =>
  classes.map(entity => ({ table: nameOf(entity), columns: SERVER_COLUMNS[nameOf(entity)] }));

/** 一行写成一句：编号在 `s` 之外的，把 `site` 也写出来 */
const describeRow = (table: Name, { id, label, site, slot, upper }: Row): string => {
  const at = site === 's' ? '' : ` @${site ?? '-'}`;
  return `${table} ${id} ${label} ${slot ?? '-'}${at}${upper === undefined ? '' : ` ^${upper ?? '-'}`}`;
};

/**
 * 装着历史、同步两个插件的一台设备
 *
 * @param server - 共用的远端
 * @param local - 本地库
 * @param classes - 用哪几张表，被引用的在前
 */
export async function openDevice(
  server: ReferenceServer,
  { adapter, create }: LocalDatabase,
  classes: readonly EntityType[]
) {
  const entities = cloneEntityClasses([...classes]) as EntityType[];
  const names = classes.map(nameOf);
  const rx = new AiaoRx({
    dbName: `rejected-cascades-${crypto.randomUUID()}`,
    context: { clientId: '甲' },
    entities,
    sync: { type: SyncType.Full, local: { adapter }, remote: { adapter: REMOTE } }
  });
  rx.adapter(adapter, create);
  rx.adapter(REMOTE, db => new ServerRemote(db, server));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  await rx.connect(adapter);
  await rx.connect(REMOTE);
  await rx.versionManager.getCurrentBranch();

  const classOf = (name: Name) => entities[names.indexOf(name)];
  const find = (name: Name, id: string) =>
    firstValueFrom((classOf(name) as unknown as { get(id: string): Observable<EntityBase> }).get(id));

  return {
    rx,
    create: async (name: Name, values: Row) => {
      const id = crypto.randomUUID();
      const entity = new (classOf(name) as unknown as new () => EntityBase)();
      await Object.assign(entity, { id, site: 's', ...values }).save();
      return id;
    },
    update: async (name: Name, id: string, values: Row) => {
      await Object.assign(await find(name, id), values).save();
    },
    remove: async (name: Name, id: string) => {
      await (await find(name, id)).remove();
    },
    switchTo: (branch: string) => rx.versionManager.switchBranch(branch),
    rows: async (): Promise<string[]> => {
      const local = (await rx.getAdapter(adapter)) as unknown as LocalAiaoRxAdapter;
      return local.transaction(async executor => {
        const out: string[] = [];
        for (const name of names) {
          const { columns, rows } = await executor.query(`SELECT * FROM ${executor.tableRef(classOf(name))}`);
          for (const values of rows) {
            out.push(describeRow(name, Object.fromEntries(columns.map((column, index) => [column, values[index]]))));
          }
        }
        return out.sort();
      }, false);
    },
    push: async () => {
      const { failures } = await rx.syncManager.push();
      expect(failures.map(({ error }) => String(error))).toEqual([]);
    },
    /** 还有改动要推的表 → 几条 */
    pending: async (): Promise<Record<string, number>> => {
      const statuses = await rx.syncManager.getAllRepositorySyncStatus();
      const counts = statuses.map(({ repository, pushableCount }) => [repository.entity, pushableCount] as const);
      return Object.fromEntries(counts.filter(([, count]) => count > 0));
    },
    remote: async () => (await rx.getAdapter(REMOTE)) as unknown as ServerRemote
  };
}

export type Device = Awaited<ReturnType<typeof openDevice>>;

/**
 * 远端的全部行，写法与 {@link openDevice} 的 `rows` 相同
 *
 * @param server - 远端
 * @param classes - 哪几张表
 */
export const serverRows = async (server: ReferenceServer, classes: readonly EntityType[]): Promise<string[]> => {
  const out: string[] = [];
  for (const name of classes.map(nameOf)) {
    out.push(...(await server.rows(name)).map(row => describeRow(name, row)));
  }
  return out.sort();
};

/** 切走再切回，业务表照日志重放得回来 */
export const expectReplayable = async (device: Device, away: string): Promise<void> => {
  const before = await device.rows();
  await device.switchTo(away);
  await device.switchTo('main');
  expect(await device.rows()).toEqual(before);
};
