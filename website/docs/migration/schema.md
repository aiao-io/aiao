# Schema 迁移

当实体结构发生变化（新增字段、重命名、数据回填）时，通过 Aiao 的 **迁移脚本** 机制在数据库连接前执行一次性数据变更。

## 迁移机制

迁移脚本在 `AiaoRx` 配置的 `migrations` 数组中声明，每条迁移实现 `MigrationType`：

```typescript
import type { MigrationType, TransactionExecutor } from '@aiao/rx';

interface MigrationType {
  name: string; // 唯一名称，按名称字典序排序执行
  up(executor: TransactionExecutor): Promise<void>; // 正向迁移
  down(): Promise<void>; // 回滚（预留）
}
```

执行规则：

1. 迁移在 `connect()` 时自动运行。打开已有的库时，它排在补建缺表**之前**：这一版新加的实体，以及用户跳过的那几版里加的实体，这时表都还没有。全新的库直接按现在的结构建表，只把迁移记为已执行，不运行 `up()`。
2. 按 `name` 字典序排序执行 —— 建议用 `0001-`、`0002-` 前缀保证顺序。
3. 已执行的迁移记录在内建的 `rx_migration` 表中，**不会重复执行**。
4. 还没执行过的迁移在同一个事务里依次运行。任何一条抛错，这一批整体回滚，`connect()` 失败；修好之后重新连接，再从头跑这一批。

> **为什么 `up()` 收 `executor`**：`up()` 是唯一能在迁移事务体内运行的用户代码。迁移里的所有数据写入必须经 `executor.getRepository(X)` 或 `executor.query()` 发出 —— 直接 `entity.save()` 会落回适配器队列并永久挂起（队列的唯一槽位正被本次迁移所在的事务占用）。形参可省略（TS 允许形参更少），不写数据的迁移无需关心它。

## 内建系统迁移

SQLite 系列适配器与 PGlite 会在应用迁移、业务 Repository 和新版 change trigger 启用前，自动升级 Aiao 自己维护的系统表。应用不需要为 `rx_change` 编写迁移脚本。

- 系统迁移先获取后端排他升级锁，以排除正在执行的旧写事务；锁获取失败时 `connect()` 会中止。
- DDL、旧数据兼容处理、trigger 重建和系统版本水位在同一事务提交。任一步失败都会整体回滚，修复问题后可直接重连重试。
- `__rx_system_schema__:` 与 `__rx_change_codec__:` 是保留的 migration 名称前缀，应用 migration 不得使用。
- 当前客户端发现数据库系统 schema 或 change codec 高于自身支持版本时会直接拒绝连接，不会猜测格式或继续读写。

## 迁移的排他性与失败恢复

系统迁移整体跑在**一个后端排他事务**里（SQLite 是 `BEGIN EXCLUSIVE`，PGlite 是表锁 + `tx`）：

- 拿不到锁就抛 `AiaoRxSystemMigrationLockError` 并中止 `connect()`，业务 trigger 不启动 —— 这排除的是**同一后端上正在执行的写事务**。
- DDL、旧数据兼容处理、trigger 重建和系统版本水位在同一事务提交；任何一步失败都整体回滚，崩溃后数据库仍停在事务开始前的状态，不会留下半迁移 schema。
- 因此迁移**没有需要人工清理的中间状态**：修好问题后直接重连即可重试，不需要手工改任何系统表。

> Aiao **不提供**跨 Tab / Worker / 进程的 writer lease 或 epoch fencing。排他性只到 SQLite / PGlite
> 自身的锁为止：它能挡住同时在写的事务，但挡不住一个「先连上、又长时间挂起、之后才恢复」的旧客户端。
> 这类跨 realm 排他必须由发布系统承担（见下节）。

## 发布顺序

发布必须分为三个门：

1. **桥接版本**：先发布一个不改系统 schema / change codec 的版本，让所有运行实例都升到它 —— 它是迁移版本的锚点，用来确保「迁移发生时，在线的客户端都已经是新代码」。
2. **迁移版本**：桥接版本覆盖全部运行实例后，才允许发布会提升系统 schema 或 change codec 的版本；发布前运行 SQLite 多进程与 PGlite Worker/Tab 迁移套件。
3. **旧 bundle 门禁**：阻止低于最低桥接版本的离线 bundle 重新写入，可使用强制更新、缓存失效、服务端版本门禁或新的数据库命名空间。不能让旧 bundle 连接已迁移数据库。

仓库发布通过 `requirements/migration-release.json` 声明本次发布类型（`normal` / `bridge` / `migration`）、桥接 tag、最低桥接版本和旧 bundle 策略，并由 `pnpm nx run @aiao/source:migration-release-gate` 校验。迁移版本缺少任一项时发布会 fail-closed；桥接 tag 还必须真实存在、是发布提交的祖先，并包含系统迁移实现。

部署回滚不能把旧 bundle 直接指向已升级数据库；必须恢复升级前备份，或切换到新的数据库命名空间。运行时**没有**任何机制能识别并拒绝一个离线的旧 bundle —— 第 3 道门是唯一的防线。

系统迁移是单向升级。升级后的数据库不承诺能被旧版客户端重新打开；发布新客户端前应先阻止旧版本继续写入，并确保所有运行实例一起升级。需要回退应用版本时，请恢复升级前的数据库备份，不要让旧客户端直接连接已升级库。

## 声明迁移

```typescript
import { AiaoRx } from '@aiao/rx';

const db = new AiaoRx({
  dbName: 'myapp',
  entities: [Todo],
  migrations: [
    {
      name: '0001-backfill-todo-completed',
      async up(executor) {
        // 把缺失的 completed 补为 false。持有 executor 才算「在迁移事务内」
        await executor.query(`UPDATE ${executor.tableRef(Todo)} SET "completed" = false WHERE "completed" IS NULL`);
      },
      async down() {
        // 预留：如需回滚在此实现
      }
    }
  ]
});

await db.connect('sqlite');
```

这段假定 `todo` 表和 `completed` 列从第一版就有。后来才加的表和列，要像下一节那样先查再动。

## 在迁移里手写加列

给已有实体加字段时，已有库的表里没有这一列，要在迁移里自己补。先看表和列在不在，再决定加不加。有两种库不检查就会每次打开都失败：

- **库里还没有这张表。** 用户跳过了引入这个实体的那一版。这时不用加：迁移跑完之后补建缺表，建出来就带着新列。
- **表里已经有这一列。** 先发的那一版给实体加了字段却忘了写迁移，在那一版上新建的库就是这样。

SQLite 系列：

```typescript
{
  name: '0002-add-note-level',
  async up(executor) {
    const table = executor.tableRef(Note); // 带双引号的物理表名，例如 "app$note"
    const { rows } = await executor.query('SELECT name FROM pragma_table_info(?)', [table.slice(1, -1)]);
    const columns = rows.map(([name]) => name);
    if (columns.length === 0 || columns.includes('level')) return;
    await executor.query(`ALTER TABLE ${table} ADD COLUMN "level" TEXT`);
  },
  async down() {}
}
```

PGlite：

```typescript
{
  name: '0002-add-note-level',
  async up(executor) {
    await executor.query(`ALTER TABLE IF EXISTS ${executor.tableRef(Note)} ADD COLUMN IF NOT EXISTS "level" TEXT`);
  },
  async down() {}
}
```

迁移跑完，连接接着按新结构重建变更触发器，之后新列的改动照常进变更日志，能同步，也能撤销。0.0.31 及更早的版本不重建：新列的改动写进了表，却不进变更日志，也不报错。用那些版本手写加过列的库，升级后第一次打开时重建一次。

有三件事重建管不到：

- **迁移里给新列回填的值不进变更日志。** 远端和其他设备拿不到这些值。只在本机用、但用了分支的应用也会丢值：建分支之后新建的行，切走再切回来，回填的值就空了。这两种应用在迁移里只加列，回填放到连接之后，见[下一节](#连接之后给新列回填)。
- **漏记的改动不会自己补上。** 把那一列改成别的值保存，再改回来保存，下一次推送就会带上它。原值再保存一遍不算改动。
- **不要再用旧版本打开同一个库。** 旧版本打开库、切换分支、拉取到改动时（SQLite 系还包括批量写入），会按旧结构改写触发器。改写之后，新列的改动不进变更日志；停在分支上来回切换，新列的值还会丢。旧版本关掉之后，新版本下一次打开会重建。有一种情况例外：旧标签页一直开着，在新版本打开之后才改写，这时新版本重新打开也不重建，要等它自己切换一次分支，或拉取到一次改动（SQLite 系批量写入一次也行）。所以发版时要让旧标签页先退出，见[发布顺序](#发布顺序)里的旧 bundle 门禁。

## 连接之后给新列回填

等 `connect()` 完成后用 `save()` 逐条回填，值才会进变更日志。`save()` 只记在当前分支上，所以每条分支都要切过去各写一次。例如给 `Note` 加了可空的 `heading`，用原来的 `title` 填上：

```typescript
import { firstValueFrom } from 'rxjs';

const { versionManager } = db;
const current = await versionManager.getCurrentBranch();
for (const { id, local } of await versionManager.listBranches()) {
  if (!local) continue; // 只在远端的分支
  await versionManager.switchBranch(id);
  const notes = await firstValueFrom(Note.findAll({ where: { combinator: 'and', rules: [] } }));
  for (const note of notes) {
    if (note.heading !== null) continue; // 已经填过
    note.heading = note.title;
    await note.save();
  }
}
await versionManager.switchBranch(current.id);
```

它会来回切分支，放在应用显示数据之前跑。中途关掉了，下次打开再跑一遍就行。没装历史插件的应用没有分支，也没有 `versionManager`，只要中间那段循环。

迁移里已经填成同一个值的，再存原值不算改动，不会进变更日志：先改成别的值保存，再改回来保存，同样每条分支各做一次。

## 在迁移里改名、删列

**直接改列名只适合没有分支、也不同步的库。** 已经记下的变更日志仍用旧列名：

- 用了分支的，切走再切回来，建分支之后新建的行拿不到新列的值。列必填时切不回来，列可空时值变空。
- 要同步的，还没推送的改动推出去仍是旧列名。

这两种应用不要改列名，分三步走：

1. 加一个可空的新列，旧列和实体上的旧字段都留着。旧字段必填的，新建时两个都要写。
2. [连接之后给新列回填](#连接之后给新列回填)，每条分支各写一次。
3. 旧列可以一直留着。要删，先确认没有用户会从第 1 步之前的版本直接升上来：那样加列和删列在一次连接里跑完，旧值来不及写进新列就没了。远端的旧列再晚一步删，还没推送的旧改动仍带着它。

改名和删列都要先删变更触发器。迁移运行时，表上还挂着按旧结构生成的触发器，连接要等全部迁移跑完才重建。它引用着被改名、删掉的列，会挡住两种写法：

- **PGlite**：改名或删列之后，同一次 `connect()` 里再写这张表就会失败，写在同一条迁移里、写在后面的迁移里都一样。
- **SQLite 系列**：删列那一句 `ALTER TABLE … DROP COLUMN` 自己就会失败。

SQLite 系列上每张表三个触发器，名字是 `<物理表名>_insert`、`<物理表名>_update`、`<物理表名>_delete`：

```typescript
{
  name: '0003-drop-note-title',
  async up(executor) {
    const table = executor.tableRef(Note); // "app$note"
    const { rows } = await executor.query('SELECT name FROM pragma_table_info(?)', [table.slice(1, -1)]);
    if (!rows.some(([name]) => name === 'title')) return; // 表还没有，或者已经删过
    for (const event of ['insert', 'update', 'delete']) {
      await executor.query(`DROP TRIGGER IF EXISTS "app$note_${event}"`);
    }
    await executor.query(`ALTER TABLE ${table} DROP COLUMN "title"`);
  },
  async down() {}
}
```

PGlite 上每张表一个，名字是 `<表名>_change_trigger`：

```typescript
{
  name: '0003-drop-note-title',
  async up(executor) {
    const table = executor.tableRef(Note); // "app"."note"
    await executor.query(`DROP TRIGGER IF EXISTS "note_change_trigger" ON ${table}`);
    await executor.query(`ALTER TABLE IF EXISTS ${table} DROP COLUMN IF EXISTS "title"`);
  },
  async down() {}
}
```

直接改列名时，把 `DROP COLUMN` 那一句换成 `RENAME COLUMN "title" TO "heading"`，其余一样。PGlite 的改名不支持 `IF EXISTS`，要像 SQLite 那段一样先查列在不在。

**触发器用的是建它时的表名。** 表在迁移里改过名、之后还没有用 0.0.32 或更新的版本打开过的，触发器仍叫旧表名。这时新旧两个名字都要 `DROP TRIGGER IF EXISTS`，只删新名字的，这次升级会失败，重试也一样。

删掉触发器之后，这次迁移里对这张表的写入不进变更日志，与迁移里回填新列一样处理。

> 逐版升级测不出触发器的问题：每打开一次，触发器就按当时的结构重建一次。跳过几个版本的用户，全部迁移在一次 `connect()` 里跑完，才会碰到。发版前拿还有人在用的最早版本建一个库，直接用新版本打开试一次；用了分支的，再切走、切回来看一遍值在不在。

### 必填改成可空

已经发布过的必填字段改成可空（`nullable: true`），要在同一版里加一条迁移，把旧库里的这一列也放开。平台不改旧列的约束：在必填的那一版上建的库，这一列一直是非空的。`connect()` 不报错，之后才出问题：

- 在这些设备上，新建时不填这个字段，或者把它清空，`save()` 会报数据库的非空约束错误。
- 应用要同步的，别的设备把它留空或者清空之后，这些设备的 `pull()`、`sync()` 每次都失败。**这一轮拉取的内容全部不写，别的实体也一样**，之后什么都拉不下来。单独调用 `push()` 仍能把本机的改动推上去。

已经发布了可空的那一版、有设备卡住了的，再发一版带上这条迁移就行：设备升级之后接着拉取，没推送的改动还在，迁移本身不进变更日志。

PGlite：

```typescript
{
  name: '0004-relax-note-level',
  async up(executor) {
    // 前面的迁移写过这张表的，不先结清外键检查就改不了表
    await executor.query('SET CONSTRAINTS ALL IMMEDIATE');
    await executor.query(`ALTER TABLE IF EXISTS ${executor.tableRef(Note)} ALTER COLUMN "level" DROP NOT NULL`);
    await executor.query('SET CONSTRAINTS ALL DEFERRED');
  },
  async down() {}
}
```

SQLite 3.53 及以上（`rx-adapter-wa-sqlite`、`rx-adapter-sqlite-wasm`、`rx-adapter-sqlite` 与小程序自带的都够；Electron 先用 `SELECT sqlite_version()` 查）：

```typescript
{
  name: '0004-relax-note-level',
  async up(executor) {
    const table = executor.tableRef(Note); // "app$note"
    const { rows } = await executor.query('SELECT name FROM pragma_table_info(?)', [table.slice(1, -1)]);
    if (rows.length === 0) return; // 表还没有
    await executor.query(`ALTER TABLE ${table} ALTER COLUMN "level" DROP NOT NULL`);
  },
  async down() {}
}
```

更低的 SQLite 没有这一句（`rx-adapter-sqliteai` 是 3.50.4，`rx-adapter-tauri` 是 3.48.0），要换成一个新列：

```typescript
{
  name: '0004-relax-note-level',
  async up(executor) {
    const table = executor.tableRef(Note); // "app$note"
    const name = table.slice(1, -1);
    const { rows } = await executor.query(
      `SELECT type, dflt_value FROM pragma_table_info(?) WHERE name = 'level' AND "notnull" = 1`,
      [name]
    );
    if (rows.length === 0) return; // 表还没有，或者这一列已经可空
    const [type, value] = rows[0];
    const { rows: indexes } = await executor.query(
      `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL`,
      [name]
    );
    for (const event of ['insert', 'update', 'delete']) {
      await executor.query(`DROP TRIGGER IF EXISTS "app$note_${event}"`);
    }
    for (const [index] of indexes) await executor.query(`DROP INDEX "${index}"`);
    const byDefault = value === null ? '' : ` DEFAULT ${value}`;
    await executor.query(`ALTER TABLE ${table} ADD COLUMN "level_next" ${type}${byDefault}`);
    await executor.query(`UPDATE ${table} SET "level_next" = "level"`);
    await executor.query(`ALTER TABLE ${table} DROP COLUMN "level"`);
    await executor.query(`ALTER TABLE ${table} RENAME COLUMN "level_next" TO "level"`);
    for (const [, sql] of indexes) await executor.query(sql);
  },
  async down() {}
}
```

换成新列的写法有两种列要留意：

- **布尔、枚举、JSON、数组**：换不了，`DROP COLUMN` 会报错，整个升级回滚，旧数据不动。要同步的应用先调用 `push()` 推完本机的改动，再换一个 `dbName` 重新拉取。
- **关系的外键列**：`ADD COLUMN` 那一句末尾要按关系的声明补上 `REFERENCES "app$todo"("id")`，声明了 `onDelete`、`onUpdate` 的也写上。漏了不报错，但外键约束就没有了。

三种写法都一样：远端的这一列要先允许为空，再发布客户端。还在用旧版本的设备，拉取到空值同样会卡住，升级到带着迁移的版本才恢复。

## 命名与顺序建议

- 用零填充的数字前缀（`0001-`、`0002-`）保证字典序即执行序。
- `name` 一旦发布不要修改 —— 改名会被视为新迁移而重复执行。
- 每条迁移保持幂等友好：即使部分执行过也能安全重跑。

## 注意事项

1. 迁移运行时，库里只有旧版本留下的表和列。还没有的表不能读写；新字段的列先补上，才能经 `executor.getRepository(X)` 写它或按它筛选。
2. 迁移记录持久化在本地库中，卸载/清空数据库会重置迁移历史。
3. 复杂结构变更（重命名字段、拆表）建议：新增字段 → 回填 → 逐步淘汰旧字段，分几个版本完成，步骤见[在迁移里改名、删列](#在迁移里改名删列)。
4. 不要只把已经发布过的必填字段改成可空：旧库里的列仍是非空的，要在同一版里用迁移放开，见[必填改成可空](#必填改成可空)。

## 参考

- [适配器切换与数据迁移](./adapters.md)
- [v0 → 1.0 升级](./v1.md)
