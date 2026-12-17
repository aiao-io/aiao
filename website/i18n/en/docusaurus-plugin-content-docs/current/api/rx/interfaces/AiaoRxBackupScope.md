# AiaoRxBackupScope

Defined in: [rx/src/backup/backup.interface.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L18)

备份范围声明（AC#14）。

## Remarks

归档只含数据库；`rx-plugin-storage` 管理的外置文件本体**不在**其中，
调用方必须另行备份，不能据此报告「完整应用备份成功」。

## Properties

### database \{#database\}

```ts
readonly database: "included";
```

Defined in: [rx/src/backup/backup.interface.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L20)

数据库全部持久化状态（用户表、系统表、变更历史、keyring 非秘密元数据）。

---

### externalFiles \{#externalfiles\}

```ts
readonly externalFiles: "excluded";
```

Defined in: [rx/src/backup/backup.interface.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L22)

外置文件内容。
