/**
 * @fileoverview 推送次序：几列一起的外键配 `SET NULL`，删上级也要等下级挪走。
 *
 * @remarks
 * 只有一列的外键先删上级不丢行，只是那一列被置空，下级接着推上来就改回来了。几列的外键会把共用的那一列（租户）一起置空：
 * 下级推上来的只有它改过的那几列，租户就这样丢了；租户不许为空的，删除直接报错，每次重推都停在那里。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  OnDeleteAction,
  PropertyType,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { ReferenceServer, ReferenceSqlRemote } from './reference-sql-remote-fixture.js';
import { SCRIPTED_REMOTE_ADAPTER } from './scripted-remote-fixture.js';

@Entity({
  name: 'Area',
  properties: [
    { name: 'tenant', type: PropertyType.string },
    { name: 'code', type: PropertyType.string }
  ],
  indexes: [{ name: 'area_code', properties: ['tenant', 'code'], unique: true }]
})
class Area extends EntityBase {}

@Entity({
  name: 'Label',
  properties: [
    { name: 'tenant', type: PropertyType.string, nullable: true },
    { name: 'areaCode', type: PropertyType.string, nullable: true }
  ],
  foreignKeys: [
    {
      ...{ name: 'label_area', properties: ['tenant', 'areaCode'], mappedEntity: 'Area' },
      ...{ mappedProperties: ['tenant', 'code'], onDelete: OnDeleteAction.SET_NULL }
    }
  ]
})
class Label extends EntityBase {}

let server: ReferenceServer | undefined;
let rx: AiaoRx | undefined;
afterEach(async () => {
  await rx?.disconnectAll();
  await server?.close();
});

const open = async (tenant: string): Promise<readonly EntityType[]> => {
  server = await ReferenceServer.open([
    { entity: 'Area', columns: 'tenant text NOT NULL, code text NOT NULL, UNIQUE (tenant, code)' },
    {
      entity: 'Label',
      columns: `${tenant}, "areaCode" text,
        FOREIGN KEY (tenant, "areaCode") REFERENCES public."Area" (tenant, code) ON DELETE SET NULL`
    }
  ]);
  const remote = server;
  const entities = cloneEntityClasses([Area, Label]);
  rx = new AiaoRx({
    dbName: `push-order-composite-${crypto.randomUUID()}`,
    context: { clientId: '甲' },
    entities,
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: SCRIPTED_REMOTE_ADAPTER } }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => new ReferenceSqlRemote(db, remote));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  await rx.connect('pglite');
  await rx.connect(SCRIPTED_REMOTE_ADAPTER);
  await rx.versionManager.getCurrentBranch();
  return entities;
};

const create = async (EntityClass: EntityType, values: Record<string, string>): Promise<EntityBase> => {
  const instance = Object.assign(new (EntityClass as unknown as new () => EntityBase)(), values);
  await instance.save();
  return instance;
};

describe('标签换到别的区域，删掉旧区域', { timeout: 60_000 }, () => {
  it.each([
    ['可空', 'tenant text'],
    ['不可空', 'tenant text NOT NULL']
  ])('租户%s：标签的租户还在，两边一致', async (_, tenant) => {
    const [AreaClass, LabelClass] = await open(tenant);
    const old = await create(AreaClass, { tenant: '甲', code: 'A1' });
    await create(AreaClass, { tenant: '甲', code: 'B2' });
    const label = await create(LabelClass, { tenant: '甲', areaCode: 'A1' });
    const push = async () => (await rx!.syncManager.push()).failures.map(({ error }) => String(error));
    expect(await push()).toEqual([]);

    await Object.assign(label, { areaCode: 'B2' }).save();
    await old.remove();
    expect(await push()).toEqual([]);

    const moved = { tenant: '甲', areaCode: 'B2' };
    expect(await server!.rows('Label')).toMatchObject([moved]);
    const repository = LabelClass as unknown as { findAll(options: object): never };
    const local = await firstValueFrom(repository.findAll({ where: { combinator: 'and', rules: [] } }));
    expect(local).toMatchObject([moved]);
  });
});
