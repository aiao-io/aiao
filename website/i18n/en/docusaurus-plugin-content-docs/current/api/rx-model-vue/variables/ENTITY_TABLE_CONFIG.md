# ENTITY_TABLE_CONFIG

```ts
const ENTITY_TABLE_CONFIG: InjectionKey<EntityTableConfig>;
```

Defined in: [rx-model-vue/src/entity-table/config.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/entity-table/config.ts#L10)

实体表格配置注入键（对齐 Angular 侧的 `ENTITY_TABLE_CONFIG` DI 令牌）。

应用层通过 `provide(ENTITY_TABLE_CONFIG, { tooltipDelay: 200 })` 提供全局配置；
未提供时使用默认值。
