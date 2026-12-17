# AiaoRxBackupManifest

Defined in: [rx/src/backup/backup.interface.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L36)

归档元数据。写在归档最前面，恢复时在写入目标之前完成兼容性校验。

## Properties

### adapter \{#adapter\}

```ts
readonly adapter: object;
```

Defined in: [rx/src/backup/backup.interface.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L42)

#### engine

```ts
readonly engine: string;
```

数据库引擎，例如 `postgres`。

#### engineCompatibility

```ts
readonly engineCompatibility: string;
```

引擎数据格式兼容键；恢复时必须与目标逐字相等。

#### engineVersion

```ts
readonly engineVersion: string;
```

引擎完整版本，仅作记录。

#### extensions

```ts
readonly extensions: readonly string[];
```

源库加载的扩展；目标必须全部提供。

#### name

```ts
readonly name: string;
```

adapter 标识，例如 `pglite`。

#### storage

```ts
readonly storage: string;
```

源存储后端，例如 `memory` / `idb`，仅作记录。

---

### constraintFingerprint? \{#constraintfingerprint\}

```ts
readonly constraintFingerprint?: string;
```

Defined in: [rx/src/backup/backup.interface.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L71)

实体级存储约束指纹（[getAiaoRxBackupConstraintFingerprint](/api/rx/functions/getAiaoRxBackupConstraintFingerprint.md) 的结果）。

#### Remarks

0.0.28 及更早写的归档没有这一项：恢复时只比其余各项（这类归档能核对的上限），只差约束的配置要等
`connect()` 的约束漂移检查才发现。旧版本读到带这一项的归档会忽略它，格式版本不变。

---

### createdAt \{#createdat\}

```ts
readonly createdAt: string;
```

Defined in: [rx/src/backup/backup.interface.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L40)

快照捕获时间（ISO 8601）。

---

### encryption \{#encryption\}

```ts
readonly encryption:
  | {
  authDomain: string;
}
  | null;
```

Defined in: [rx/src/backup/backup.interface.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L73)

加密认证域；无加密列时为 `null`。

---

### format \{#format\}

```ts
readonly format: "rx-backup";
```

Defined in: [rx/src/backup/backup.interface.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L37)

---

### formatVersion \{#formatversion\}

```ts
readonly formatVersion: 1;
```

Defined in: [rx/src/backup/backup.interface.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L38)

---

### rx \{#rx\}

```ts
readonly rx: object;
```

Defined in: [rx/src/backup/backup.interface.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L56)

#### changeCodecVersion

```ts
readonly changeCodecVersion: number;
```

#### systemSchemaVersion

```ts
readonly systemSchemaVersion: number;
```

#### version

```ts
readonly version: string;
```

源 AiaoRx 版本，仅作记录；数据兼容性由下面两个版本号决定。

---

### schemaFingerprint \{#schemafingerprint\}

```ts
readonly schemaFingerprint: string;
```

Defined in: [rx/src/backup/backup.interface.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L63)

[computeAiaoRxSchemaFingerprint](/api/rx/functions/computeAiaoRxSchemaFingerprint.md) 的结果。

---

### scope \{#scope\}

```ts
readonly scope: AiaoRxBackupScope;
```

Defined in: [rx/src/backup/backup.interface.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup.interface.ts#L41)
