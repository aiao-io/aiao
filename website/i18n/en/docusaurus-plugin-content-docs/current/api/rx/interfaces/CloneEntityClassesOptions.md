# CloneEntityClassesOptions

Defined in: [rx/src/entity/clone-entity-classes.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/clone-entity-classes.ts#L122)

[cloneEntityClasses](/api/rx/functions/cloneEntityClasses.md) 的选项。

## Properties

### access? \{#access\}

```ts
readonly access?: EntityAccessOptions;
```

Defined in: [rx/src/entity/clone-entity-classes.ts:137](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/clone-entity-classes.ts#L137)

克隆体的访问声明（US-029、US-039），整份替换源类的 `access`

#### Remarks

同一组业务实体在不同库里按不同口径判定时用它：按团队分库时，团队库里的克隆取库级作用域
（`{ scope: 'database' }`，实例要给 `AiaoRxOptions.access.scope`），另一个库里的原类照旧不判。形状在 `AiaoRx.init()` 校验。

---

### log? \{#log\}

```ts
readonly log?: false;
```

Defined in: [rx/src/entity/clone-entity-classes.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/clone-entity-classes.ts#L129)

克隆体不写变更日志（元数据 `log: false`）：新实例的库不建变更日志触发器

#### Remarks

只读检出位的快照库用它：快照是另一条线建立时刻的数据，不在任何分支上，没有变更可记。

---

### permissions? \{#permissions\}

```ts
readonly permissions?: EntityPermissionOptions;
```

Defined in: [rx/src/entity/clone-entity-classes.ts:149](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/clone-entity-classes.ts#L149)

克隆体的写权限（US-027、US-029）：按操作覆盖在源类的声明之上，没给的操作沿用源类，与子类声明同一个就近规则

#### Example

```ts
cloneEntityClasses(entities, {
  access: { scope: 'database' },
  permissions: `{ create: { requires: 'edit' }, update: { requires: 'edit' }, delete: { requires: 'edit' } }`
});
```
