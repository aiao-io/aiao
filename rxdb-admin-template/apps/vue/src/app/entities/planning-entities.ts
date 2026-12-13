import { Entity, EntityBase, PropertyType, RelationKind } from '@aiao/rxdb';

/**
 * 第二组业务实体（ADMIN-US-101，D-13）：项目 → 里程碑，命名空间 `planning`。
 *
 * @remarks 与协作包测试里「换一套业务实体」的夹具（`team-entities.testing.ts` 的 `planningEntities`）同一组字段，
 * 验证资产样例之外的业务按同一条路径接入：实体声明在这里，{@link PLANNING_ENTITIES} 并进 `workbench-entities.ts` 的 `ENTITIES`，
 * 命名空间加进 `app.config.json` 的 `visibleNamespaces`，显示名补进 `domain-messages.ts`，图标补进工作台菜单，
 * 概览的统计卡随注册的实体自动派生（ADMIN-US-247）。注册即进工作台（ADMIN-US-246 AC#8，数据模式编号 2），见 `workbench-entities.ts`。
 *
 * 显示用的字段叫 `name`（夹具里是 `title` / `label`）：关联下拉与关联字段按被引用记录的 `name`（或 `displayName`）显示，
 * 没有这个字段时显示记录 id。
 */

@Entity({
  name: 'Project',
  namespace: 'planning',
  tableName: 'planning_project',
  displayName: '项目',
  properties: [
    { name: 'name', type: PropertyType.string, unique: true, required: true, searchable: true, displayName: '项目名' },
    { name: 'active', type: PropertyType.boolean, displayName: '进行中', nullable: true }
  ],
  relations: [
    {
      name: 'milestones',
      displayName: '里程碑',
      kind: RelationKind.ONE_TO_MANY,
      mappedEntity: 'Milestone',
      mappedProperty: 'project'
    }
  ]
})
export class Project extends EntityBase {
  name!: string;
  active?: boolean;
}

@Entity({
  name: 'Milestone',
  namespace: 'planning',
  tableName: 'planning_milestone',
  displayName: '里程碑',
  properties: [
    { name: 'name', type: PropertyType.string, required: true, searchable: true, displayName: '名称' },
    {
      name: 'points',
      type: PropertyType.integer,
      format: { kind: 'number', min: 0 },
      displayName: '点数',
      nullable: true
    },
    {
      name: 'due',
      type: PropertyType.date,
      format: { kind: 'dateTime', display: 'date' },
      displayName: '截止',
      nullable: true
    }
  ],
  relations: [
    {
      name: 'project',
      displayName: '项目',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Project',
      mappedProperty: 'milestones'
    }
  ]
})
export class Milestone extends EntityBase {
  name!: string;
  points?: number;
  due?: string;
  projectId!: string;
}

/** planning 夹具的实体（注册顺序：被引用的项目在前）。 */
export const PLANNING_ENTITIES = [Project, Milestone] as const;
