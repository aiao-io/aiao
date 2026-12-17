# SqliteBackupStorage

```ts
type SqliteBackupStorage =
  | {
      kind: 'memory';
      label: string;
    }
  | {
      kind: 'persistent';
      label: string;
      storageKey: string;
    }
  | {
      actual: string;
      field: string;
      kind: 'unsupported';
    };
```

Defined in: [rx-adapter-sqlite-core/src/backup/sqlite-backup.interface.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/backup/sqlite-backup.interface.ts#L25)

adapter 当前配置对应的存储后端，决定能否备份 / 恢复以及恢复走哪条路径。

- `memory`：库只活在当前 adapter 实例里，恢复出来的连接由它直接接管
- `persistent`：库落在浏览器持久化存储里，恢复由 Web Lock 与库内标记表保护，之后正常连接即可
- `unsupported`：尚未交付的组合，备份与恢复都报 `unsupported_combination`

## Union Members

### Type Literal

```ts
{
  kind: 'memory';
  label: string;
}
```

#### kind

```ts
readonly kind: "memory";
```

#### label

```ts
readonly label: string;
```

写进 manifest 的 `adapter.storage`，例如 `memory`。

---

### Type Literal

```ts
{
  kind: 'persistent';
  label: string;
  storageKey: string;
}
```

#### kind

```ts
readonly kind: "persistent";
```

#### label

```ts
readonly label: string;
```

写进 manifest 的 `adapter.storage`，例如 `idb` / `opfs`。

#### storageKey

```ts
readonly storageKey: string;
```

同一份持久化库的唯一键，锁名以它为准。

---

### Type Literal

```ts
{
  actual: string;
  field: string;
  kind: 'unsupported';
}
```

#### actual

```ts
readonly actual: string;
```

该选项的实际值。

#### field

```ts
readonly field: string;
```

导致不支持的选项名，写进错误的 `details.field`。

#### kind

```ts
readonly kind: "unsupported";
```
