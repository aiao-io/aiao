# EXCLUSION_VIOLATION_MESSAGE_PREFIX

```ts
const EXCLUSION_VIOLATION_MESSAGE_PREFIX: 'rx:exclusion_violation:' = 'rx:exclusion_violation:';
```

Defined in: [rx/src/system/exclusion-violation.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/exclusion-violation.ts#L30)

SQLite 排他触发器 `RAISE` 消息的前缀（PG 侧插件触发器也用同一格式 `rx:<kind>:<detail>`）。
