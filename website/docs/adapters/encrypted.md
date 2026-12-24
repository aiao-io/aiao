# 字段加密适配器

`@aiao/rx-adapter-encrypted` 为 `@aiao/rx` 提供**字段级 AES-GCM-256 信封加密**，让指定字段在写入数据库文件、变更日志、查询缓存和历史快照时全程保持密文，不留明文痕迹。

> 加密在适配器层透明完成，上层 Repository API 无需改动。

> **目前只用于不同步的本地库，不要与云同步叠加**：换设备后解不开。密钥环的身份是每个本地库随机生成的，另一台设备或重建后的本地库拿着同一份密钥也解不开同步过来的密文。

## 安装

```bash npm2yarn
npm install @aiao/rx-adapter-encrypted
```

peer 依赖只有 `@aiao/rx` 与 `rxjs`。加密钩子由 SQLite 系核心（`@aiao/rx-adapter-sqlite-core`）与 PGlite 适配器内部接入，配合本地适配器之一使用：`@aiao/rx-adapter-wa-sqlite`、`@aiao/rx-adapter-sqlite-wasm`、`@aiao/rx-adapter-sqliteai`、`@aiao/rx-adapter-pglite`。Supabase 等远端适配器不需要此包。

## 快速开始

### 1. 标注加密字段

在 `@Entity()` 的 `properties` 里给字段加 `encrypted: true`：

```typescript
import { Entity, EntityBase, PropertyType } from '@aiao/rx';

@Entity({
  name: 'User',
  tableName: 'users',
  properties: [
    { name: 'displayName', type: PropertyType.string },
    { name: 'email', type: PropertyType.string, encrypted: true },
    { name: 'phoneNumber', type: PropertyType.string, encrypted: true }
  ]
})
class User extends EntityBase {
  displayName!: string;
  email!: string;
  phoneNumber!: string;
}
```

> `id` 由 `EntityBase` 提供，不需要也不应该自己声明主键属性。

### 2. 初始化数据库并解锁密钥环

创建 `AiaoRx` 实例，注册适配器工厂，连接后调用 `adapter.encryption.unlock()` 才能读写加密字段：

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';

const rx = new AiaoRx({
  dbName: 'app.db',
  context: { userId: 'current-user' },
  entities: [User],
  sync: {
    local: { adapter: 'wa-sqlite' },
    type: SyncType.None
  }
});

rx.adapter('wa-sqlite', async db => new AiaoRxAdapterWaSqlite(db, { vfs: 'OPFSAdaptiveVFS' }));

await rx.connect('wa-sqlite');

const adapter = await rx.getAdapter('wa-sqlite');

await adapter.encryption.unlock({
  passphrase: 'correct horse battery staple'
});

// 现在可以正常读写加密字段
await rx.entityManager.getRepository(User).create(
  new User({
    displayName: 'Ada',
    email: 'ada@example.com' // 写入时自动加密
  })
);
```

### 3. 读取时自动解密

```typescript
import { firstValueFrom } from 'rxjs';

const user = await firstValueFrom(
  User.findOne({
    where: {
      combinator: 'and',
      rules: [{ field: 'displayName', operator: '=', value: 'Ada' }]
    }
  })
);

console.log(user?.email); // 'ada@example.com'，读取时自动解密
```

## 解锁方式

`unlock()` 接受四种互斥的密钥来源：

```typescript
// 1. 口令（PBKDF2 派生密钥）
await adapter.encryption.unlock({ passphrase: 'my-passphrase' });

// 2. 原始密钥字节（32 字节 Uint8Array）
await adapter.encryption.unlock({ keyBytes: new Uint8Array(32) });

// 3. CryptoKey 对象
await adapter.encryption.unlock({ key: cryptoKey });

// 4. 异步密钥提供者（适合从 Keychain / HSM 获取）
await adapter.encryption.unlock({
  keyProvider: async () => fetchKeyFromSecureStorage()
});
```

### 空闲自动锁定

默认 5 分钟无操作后自动锁定，可通过 `idleTimeoutMs` 调整：

```typescript
await adapter.encryption.unlock({
  passphrase: 'my-passphrase',
  idleTimeoutMs: 10 * 60_000 // 10 分钟
  // idleTimeoutMs: 0          // 禁用自动锁定
});
```

锁定后读写加密字段会抛 `EncryptedLockedError`，调用 `unlock()` 重新解锁即可。

## 加密规格

| 项目     | 规格                                                |
| -------- | --------------------------------------------------- |
| 算法     | AES-GCM-256                                         |
| IV       | 每次写入生成唯一 96-bit IV                          |
| AAD      | `ns\|table\|column\|pk\|kid`（防止跨字段/跨行重放） |
| 信封格式 | `v\|alg\|kid\|iv\|ct\|tag`（6 段 base64url 文本）   |
| 存储类型 | 所有加密列在数据库中均以 `TEXT` 存储                |
| 口令派生 | PBKDF2，验证探针写入 DB，错误口令不保留密钥         |

## bigint / binary 字段的加密（US-804）

除字符串等既有类型外，加密适配器也支持加密 `PropertyType.bigint` 与 `PropertyType.binary` 字段，解密后恢复**原始运行时类型**（`bigint` / `Uint8Array`）：

```typescript
import { Entity, EntityBase, PropertyType } from '@aiao/rx';

@Entity({
  name: 'Ledger',
  tableName: 'ledgers',
  properties: [
    { name: 'amount', type: PropertyType.bigint, encrypted: true },
    { name: 'receipt', type: PropertyType.binary, encrypted: true }
  ]
})
class Ledger extends EntityBase {
  amount!: bigint;
  receipt!: Uint8Array;
}
```

编码与校验（以 `serializeForEnvelope` / `deserializeFromEnvelope` 实现为准）：

| 类型     | 信封编码     | 校验与副本语义                                                           |
| -------- | ------------ | ------------------------------------------------------------------------ |
| `bigint` | 有符号十进制 | 必须落在 64 位范围内，超出或传 `number` 在加密前抛 `TypeError`           |
| `binary` | 原字节入信封 | 只加密当前 `Uint8Array` 视图并复制明文；保存后修改原数组不影响已加密内容 |

- 读取时 binary 返回**独立副本** `Uint8Array`，不与调用方共享可变 backing buffer。
- 密文、tag 或类型标签被篡改时认证失败，不返回部分或退化值。
- 既有加密限制**不放宽**：加密的 bigint / binary 同样不能用于主键、外键、索引、唯一约束、排序或查询，违反时照旧抛 `EncryptedConfigurationError` / `EncryptedQueryError`。
- bigint 主键实体上的其他加密字段使用稳定、无歧义的 AAD（身份编码包含类型，不依赖裸 `String(id)`）。
- save / read、undo / redo 与分支切换中解密类型一致。

## 约束

以下字段**不能**标注 `encrypted: true`：

- 主键（`primaryKey: true`）
- 外键 / 关联字段
- 索引字段（`index: true`）
- 唯一约束字段（`unique: true`）
- 可排序字段（`sortable: true`）
- FTS 全文搜索字段（`searchable: true`）
- 计算字段

违反约束时 `AiaoRx` 连接阶段会抛 `EncryptedConfigurationError`，fail-fast。

对加密字段执行 `where` / `order` / `group` / FTS 查询会抛 `EncryptedQueryError`（在 SQL 生成前拦截）。

### 存量库里的明文 `DEFAULT`

加密列的建表语句不再写入 `DEFAULT`（SQLite 系与 PGlite 都是）：缺省值由适配器在加密前补齐（单条与批量 INSERT；PGlite 的 QueryCache 回填新行同样补齐），随整行一起封成信封。0.0.28 及更早版本建出的表仍保留旧的明文 `DEFAULT` 文本：SQLite 在 `sqlite_master` 里（数据库文件里可见），PGlite 在列默认值目录 `pg_attrdef` 里。两端的漂移检查都不比较 `DEFAULT`，不会因此报错。

升级**不会自动迁移**这些存量表。默认值本身敏感、或不希望 schema 里留有明文时：SQLite 需要自行重建该表（导出数据、删除旧表、按当前版本重新建表、再导入）；PGlite 对相应的列执行 `ALTER TABLE … ALTER COLUMN … DROP DEFAULT` 即可清掉。

## 错误类型

| 错误类                        | 触发场景                                  |
| ----------------------------- | ----------------------------------------- |
| `EncryptedConfigurationError` | schema 违反约束（PK/FK/index 等标注加密） |
| `EncryptedLockedError`        | 密钥环未解锁时读写加密字段                |
| `EncryptedDecryptError`       | 解密失败（数据损坏或密钥不匹配）          |
| `EncryptedUnlockError`        | 口令错误或密钥验证失败                    |
| `EncryptedQueryError`         | 对加密字段执行过滤/排序/FTS 查询          |

## MVP 范围外

当前版本不包含：

- 全库加密（仅声明字段被加密）
- 原生 Keychain / WebAuthn / Passkey 集成
- 可搜索加密（加密字段不支持查询）
- 密钥轮换（单 `kid`）
- 审计日志
- Tab 可见性变化自动重锁

## 参考

- [模型定义](/model-definition/README.md)
- [SQLite 适配器](./sqlite.md)
- [SQLite WASM 适配器](./sqlite-wasm.md)
