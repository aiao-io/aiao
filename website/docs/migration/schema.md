# Schema 迁移

当实体结构发生变化（新增字段、重命名、数据回填）时，通过 Aiao 的 **迁移脚本** 机制在数据库连接前执行一次性数据变更。

## 迁移机制

迁移脚本在 `AiaoRx` 配置的 `migrations` 数组中声明，每条迁移实现 `MigrationType`：

```typescript
import type { MigrationExecutor, MigrationType } from '@aiao/rx';

interface MigrationType {
  name: string; // 唯一名称，按名称字典序排序执行
  up(executor: MigrationExecutor): Promise<void>; // 正向迁移
  down(): Promise<void>; // 回滚（预留）
}
```

执行规则：

1. 迁移在 `connect()` 时自动运行。打开已有的库时，它排在自动补列、补建缺表**之前**：这一版新加的字段和实体，以及用户跳过的那几版里加的，这时列和表都还没有。迁移里要用它们，先用 `executor.addColumn()` 补列、`executor.ensureSchema()` 建表，见[补列的同时回填](#补列的同时回填)。全新的库直接按现在的结构建表，只把迁移记为已执行，不运行 `up()`。
2. 按 `name` 字典序排序执行 —— 建议用 `0001-`、`0002-` 前缀保证顺序。
3. 已执行的迁移记录在内建的 `rx_migration` 表中，**不会重复执行**。
4. 还没执行过的迁移依次运行，随后的列比对、补列、补建缺表与约束检查也在同一个事务里。任何一步抛错都整体回滚，`connect()` 失败，库停在升级之前；修好之后重新连接，再从头跑这一批。

> **为什么 `up()` 收 `executor`**：`up()` 是唯一能在迁移事务体内运行的用户代码。迁移里的所有数据写入必须经 `executor.getRepository(X)` 或 `executor.query()` 发出 —— 直接 `entity.save()` 会落回适配器队列并永久挂起（队列的唯一槽位正被本次迁移所在的事务占用）。形参可省略（TS 允许形参更少），不写数据的迁移无需关心它。
>
> 已有的表用 `executor.query()` 写 SQL。`getRepository(X)` 按实体**现在**的字段读写，用户跳过几版直接升级时，后来才加的列这时还没有，旧迁移里的仓储读写就会失败。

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

这段假定 `todo` 表和 `completed` 列从第一版就有。后来才加的列，要像[补列的同时回填](#补列的同时回填)那样先补上。

## 表的列与实体对不上时

旧库打开时，应用迁移跑完之后会比对每张业务表的列。有下面两种情况就抛 `AiaoRxColumnDriftError`，`connect()` 失败：

- 实体声明了、表里没有，平台又[补不了](#补不了的列)的列；
- 表里有、实体没声明，又非空且没有默认值的列。留着它，每次新增都会失败。

错误一次列出全部实体与列。`drifts` 里 `missing` 是缺的列，大多带着可以放进迁移的语句，放进去之前先看[手写 `ALTER TABLE`](#手写-alter-table)里要注意的几件事；其中平台能自动补的没有 `reason`，不用管，有 `reason` 的才要写迁移。`extra` 是多出来的旧列，在迁移里用 `executor.dropColumn()` 删，见[在迁移里改名、删列](#在迁移里改名删列)。抛出时迁移写下的内容已经一起回滚，旧数据没有动过；加上迁移再连接即可。只比列在不在，不比类型与可空性：字段从必填改成可空的，旧库里的列仍是非空的，连接时不报错，之后才出问题，见[必填改成可空](#必填改成可空)。

**同一张表又缺列又多出列，可能是字段改了名。** 照着报错做会补一个空列、删掉旧列，旧值就没了。改名要用 `RENAME COLUMN`，见[在迁移里改名、删列](#在迁移里改名删列)。

有三种列不能照上面的办法处理，报错会说明原因：

- **唯一的列**：字段或关系自己唯一，或者用在唯一索引里。用 `executor.addColumn()` 补，唯一索引由平台建。索引要用的名字，在有的用户的库里可能还被改过名的旧字段占着，写不出一条在每台设备上都对的语句。
- **主键**：给主键改列名，看起来就是缺了一列。补一个空列保不住每一行的标识，把 `columnName` 写回原来的列名，或者另建一个实体。
- **删不掉的旧列**：带着 `blockedBy`，写明是什么用着它。别的表的外键引用着的，把字段留在实体里。SQLite 系列上，这张表自己的复合外键（`foreignKeys`）用着的，把字段留在实体里，或者重建整张表；建表时就带着取值检查的列（布尔、枚举、JSON、数组），把字段留在实体里、给它一个默认值，或者重建整张表。生成列用着的，PGlite 上视图用着的，先删掉它们，或者改成不用这一列。应用自己的触发器（SQLite 系列上还有视图）要在迁移里先删掉、之后再建回来，见[删列](#删列)。

```typescript
import { AiaoRxColumnDriftError } from '@aiao/rx';

try {
  await db.connect('sqlite');
} catch (error) {
  if (!(error instanceof AiaoRxColumnDriftError)) throw error;
  for (const { entity, missing, extra } of error.drifts) {
    for (const { column, reason, statements } of missing) if (reason) console.error(entity, column, reason, statements);
    for (const { column, blockedBy } of extra) console.error(entity, column, blockedBy ?? '用 dropColumn 删掉');
  }
}
```

## 给实体加字段

给已有实体加字段，大多不用写迁移。`connect()` 打开旧库时拿表和实体比对，这几种缺列自动补上，普通索引、外键约束和类型自带的取值检查（布尔、枚举、JSON）一起建好：

- **可空的字段**，包括加密字段：旧行为空。
- **有常量默认值的字段**：旧行得到默认值。可空字段的默认值是函数、二进制、当前时间，或者字段加密时，默认值不写进旧行，旧行为空，之后新建的行照常得到默认值。
- **可空的多对一、一对一关系**：补外键列，旧行为空。

以后改默认值，只影响改了之后新建的行。旧行不变，切换分支、恢复删掉的行、打开检出位之后也不变。有两种情况，字段发布之后不要再改默认值：

- **应用要同步**：改了之后才安装的设备，拉取到加这个字段之前的旧记录，得到的是新的默认值，和从旧版升级上来的设备不一样。
- **字段必填、又是唯一的（或者用在唯一索引里），列是在迁移里用 `addColumn` 补的**：默认值没有写到列上，旧记录里没有这个字段时，按实体现在声明的默认值补。迁移里写的类型和实体声明的不同时也一样。

枚举字段也不要去掉原来当默认值的那个选项。去掉之后，旧行切走再切回来，可空的变成空，必填的变成现在的默认值。

**字段改了名、改了 `columnName`，对数据库来说就是加了一个新字段**，只改大小写也算。旧列可空或有默认值、新字段又能自动补时，没写迁移也能打开，但新字段里没有旧值，旧值留在旧列里；其余情况 `connect()` 会报错。要保住旧值，见[在迁移里改名、删列](#在迁移里改名删列)。SQLite 系列的列名不分大小写，只改大小写时不会补新列，但读出来是空的，同样要写迁移改列名。

要同步的应用还有两件事：

- 先给远端的表加上这一列，再发布新版本：新列的改动会随推送发到远端。
- 还在用旧版本的设备，拉取到别人写的新字段时会丢掉它，升级之后也不会再拉一次。要补回来，在新版本上把那一行的字段改成别的值保存，再改回来保存。

用 [QueryCache](../plugins/rx-plugin-querycache/README.md) 的实体，本机早先缓存的行新字段为空，等服务端那一行的 `updatedAt` 变了才会更新。

### 补列的同时回填

自动补列排在迁移之后。要给新字段回填，在迁移里先用 `addColumn` 把它补上。SQLite 系列与 PGlite 写法一样，`PropertyType` 从 `@aiao/rx` 导入：

```typescript
{
  name: '0002-backfill-note-level',
  async up(executor) {
    // 返回 false：表还没建，或者已经有这一列
    if (!(await executor.addColumn(Note, { name: 'level', type: PropertyType.string }))) return;
    await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'normal'`);
  },
  async down() {}
}
```

- **列的定义写在迁移里，不看实体现在的样子。** 以后实体改了、删了这个字段，这条迁移照样能跑，跳过几版直接升级的用户也不会卡住。`name` 写数据库里的列名，枚举字段另写 `enum`，加密字段另写 `encrypted: true`。
- **实体停用之后**，给它补列的旧迁移照样能跑，迁移里用到的实体类要留着。`ensureSchema` 只收还在用的实体，要把旧迁移里对它的 `ensureSchema` 和写入一起删掉。照下面「只填空着的行」写的迁移，改回看 `addColumn` 的返回值：返回 `false` 就跳过 `UPDATE`。
- **表改了名，要回头改旧迁移。** `addColumn`、`ensureSchema` 和 `tableRef` 用的都是实体现在的表名，从更早的版本直接升级时，旧迁移跑在改名之前，找不到旧表。在那条旧迁移的开头先把旧表改成现在的名字，后来改名的那条也留着。两处都写成「旧表还在才改」，不要写成「新表不在才改」，否则旧数据会留在没人读的旧表里。没有改旧迁移的，会遇到这几种情况：
  - 用 `addColumn`、`dropColumn` 的，到最后那一列还缺着、或者还没删掉，`connect()` 就报错，点名是哪条迁移、哪一列。
  - 用 `tableRef` 手写语句的，查不到表就跳过去了，**不会报错**，新字段是空的。
  - 改名的是外键引用的表：`ensureSchema`（SQLite 系列上还有补外键列的 `addColumn`）会按新名字先建一张空表，后面的改名撞上它，`connect()` 报错并点名是哪条迁移先建的。
- 这条迁移要和新字段在同一版发布。字段早一版就发出去了的，旧行已经自动补成空，`addColumn` 返回 `false`，改在[连接之后](#连接之后给新列回填)回填。
- 补出来的列一律可空，旧行为空，不会替你填默认值；实体上声明的唯一索引和普通索引，等全部迁移跑完再建。
- 这样回填的值会进变更日志，能同步到远端。它只记在库停着的那条分支上，用了分支的应用见[连接之后给新列回填](#连接之后给新列回填)。
- 用[工作树插件](../plugins/rx-plugin-working-tree/README.md)的 `exportCommits()`、`importCommits()` 交换提交的应用，不要在迁移里回填：回填的值不属于任何提交，不会随提交带出去。改在[连接之后](#连接之后给新列回填)回填并提交。这种应用的新字段要可空，或者必填并带常量默认值，否则全新的设备从头导入历史会失败。已经发布了的怎么补救，见[给交换提交的应用加字段](../plugins/rx-plugin-working-tree/README.md#给交换提交的应用加字段)。
- 迁移写下的内容不进撤销历史，用户撤销不到它。有两种例外：
  - 升级前就开着的旧标签页还能撤销掉这些值，所以发版时让旧标签页先退出，见[发布顺序](#发布顺序)。
  - 升级时设备的时钟偏快、后来校准了的，在时钟走到升级那一刻之前，这些值也能被撤销。

新实体的表用 `executor.ensureSchema([X])` 建，它只建还没有的表，不给已有的表补列。新实体的第一批数据建议等[连接之后](#连接之后给新列回填)再写：表是按实体现在的结构建的，以后给它加了必填字段，从旧版本直接升上来的用户跑到这条迁移时会因为缺值而失败。以后加的是可空字段，这条迁移大多照样能跑，有两种除外：

- 带默认值的加密字段：连接时还没有解锁，写不进去。
- 唯一又带默认值的字段，或者用在归一化唯一索引里的字段：这条迁移写了不止一行时，第二行会撞上唯一索引。回到这条迁移里，给每一行的这个字段填上不同的值。

可空字段还要留意回填。表建出来就带着这个字段，后来那一版迁移里的 `addColumn` 返回 `false`，照上面的写法会跳过回填，前面的迁移写进去的行就空着。要它们也有值，这一处不看返回值，只填空着的行：

```typescript
await executor.addColumn(Tag, { name: 'slug', type: PropertyType.string });
await executor.query(`UPDATE ${executor.tableRef(Tag)} SET "slug" = 'inbox' WHERE "slug" IS NULL`);
```

只有前面的迁移用 `ensureSchema` 建过这张表，才能这样写。别的表可能还没建，不看返回值就会报错；以后停用这个实体时，也要回来改这一处。

### 补不了的列

下面这些列，平台不替你决定旧行填什么，或者数据库加不了：

| 列                                                        | 处理办法                                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 必填，又没有常量默认值                                    | [在迁移里加列](#在迁移里加列)再回填，或者改成可空、给一个常量默认值             |
| 必填的加密字段                                            | 在迁移里加列，连接并解锁之后再回填，或者改成可空；给默认值没有用                |
| 必填，默认值是当前时间                                    | 在迁移里加列再回填，或者改成可空，旧行就留空                                    |
| 唯一、又带常量默认值，包括用在唯一索引里的                | 在迁移里用 `addColumn` 加列，给每一行填不同的值，或者去掉默认值、改成可空       |
| 用在归一化（`normalized`）唯一索引里                      | 在迁移里用 `addColumn` 加列，给每一行填不同的值；归一化索引把空值也当成同一个值 |
| 必填的关系、带默认值的关系、复合外键（`foreignKeys`）的列 | 在迁移里加列再回填，见[外键列](#外键列)                                         |
| 主键                                                      | 加不了。只是改了列名的，把 `columnName` 写回去；否则另建一个新实体              |

表里说的「改成可空」，只用于必填的那一版还没有发布过的字段。已经发布过的，见[必填改成可空](#必填改成可空)。

唯一索引那两行不看库里有几行数据：同一个应用在每台设备上结论相同。

`connect()` 遇到它们会抛 `AiaoRxColumnDriftError`，一次列出全部实体与列，附上处理办法，库停在升级之前。

另外三种情况报的是别的错误：

- **字段自己声明了 `check`，或者实体新加了检查、条件唯一、区间排他、高级索引**：这些是存储约束，平台不替你加在旧数据上，`connect()` 抛 `AiaoRxConstraintDriftError`。在迁移里补上，见[已有表与约束漂移](../model-definition/constraints.md#已有表与约束漂移)。
- **全文搜索的字段**：实体原来就有搜索索引，再给别的字段加上 `searchable`，搜索插件会抛 `SearchSchemaMismatchError`，处理见[搜索插件](../plugins/rx-plugin-search/README.md#schema-漂移处理)。实体的第一个 `searchable` 字段不受影响，索引自动建好。
- **新实体的复合外键（`foreignKeys`）引用了旧表的几列**：这几列要有唯一索引。被引用的实体后来才声明这个索引的，平台给旧表补上，但旧数据里有重复的值就补不了；实体没有声明，或者声明里写了 `normalized`、`method`、`dialects` 的，平台也不替你建。这几种 `connect()` 都会抛 `AiaoRxError`，写明是哪条外键、哪几列。有重复的，在迁移里先把值改好，要写在 `ensureSchema` 建新实体、`addColumn` 补指向它的关系列之前；没有声明的，给被引用的实体声明一个恰好由这几列组成的唯一索引。

  给已有的唯一索引换列、加列时，名字也一起换；引用它的实体还在用的，原来的索引也要照旧声明。不换名字的话，索引用上了这次新加的列、旧的那个又正被外键用着时，换不掉，`connect()` 会报错。0.0.31 不改已有表的索引，照样打得开，所以应用以前这样改过的，跳过几版直接升级的用户会遇到这个错误，发布前先换好名字。换的都是早就有的列、也没有新外键要用它时，平台不改旧库里的索引，也不报错，要在迁移里自己删掉再建。

  被引用的列不要改名让开、再补一个同名的：外键跟着旧列走，以后新写的行引用不上。直接在原来的列上改值。

  索引建好之后才发布的迁移，不能再写出重复的值，中途暂时重复也不行。在那之前就发布的迁移，逐版升级的用户早已跑过，不受影响；跳过几版直接升级、途中又用 `ensureSchema` 或 `addColumn` 建了新实体的表的，索引会提前建好，旧迁移也会撞上。

  0.0.32 及更早的版本在 SQLite 系列上不查这个索引，照样打得开，之后新旧两张表都写不了。已经这样发布过的，升级后平台会补上索引，时间在迁移跑完之后：迁移里要改被引用的那几列、或者往这两张表里写的，先用 `CREATE UNIQUE INDEX IF NOT EXISTS` 按声明的名字与列建好；库里有同名、列不同的，建之前先用 `DROP INDEX IF EXISTS` 删掉它。没有声明这个索引的、同名的旧索引正被别的外键用着的，补不上，打开时也不报错，照上面说的补声明、换名字；正被用着的不要删。旧数据有重复值的库也补不上，仍然写不了：在迁移里先查新实体的表，已经建了又是空的，就用 `DROP TABLE` 删掉，再改重复的值，表和索引会在迁移跑完后建好。表里有数据的不要删，那是新装的设备，它没有这个问题。

反过来，从实体上删掉一个字段，表里的旧列还在。旧列可空或有默认值时，应用照常读写；用 `exportCommits()` / `importCommits()` 交换提交的应用除外，它们要[留着这个字段的声明](../plugins/rx-plugin-working-tree/README.md#从交换提交的应用里去掉字段)。必填又没有默认值时，之后每次新增都会失败，所以也在连接时用 `AiaoRxColumnDriftError` 报出来，由你[在迁移里删掉它](#在迁移里改名删列)。

## 在迁移里加列

补不了的列要在迁移里自己加，再回填。下面的 `level` 必填，没有默认值：

```typescript
{
  name: '0003-add-note-level',
  async up(executor) {
    if (!(await executor.addColumn(Note, { name: 'level', type: PropertyType.string }))) return;
    await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'normal'`);
  },
  async down() {}
}
```

这样补上的列在旧库里是可空的，新建的库里是必填。漏填这个字段时，新建的库保存报错，旧库会存成空值，所以必填要由应用自己在保存前检查。

`addColumn` 不填旧行，要由迁移回填。字段带着常量默认值的也一样，回填就填这个默认值：重放加字段之前的旧记录时（切换分支、拉取、恢复删掉的行），平台按默认值补，和新装的设备一致。旧行留空的，切走再切回来会变成默认值；回填过的值还在。

唯一的字段、用在唯一索引里的字段除外，默认值不写到列上：几行旧记录都补成它，就撞在一起了。可空的，重放时留空。

这只管 `addColumn` 补的列。新装的库建表时列上就带着默认值，拉取到两行加字段之前的旧记录照样会撞；字段必填的，升级上来的设备也会。所以给唯一的字段设成可空，不要带常量默认值。

### 外键列

关系的外键列同样用 `addColumn` 补，`type` 写对端主键的类型：

```typescript
await executor.addColumn(Note, { name: 'folderId', type: PropertyType.uuid });
```

外键约束、级联和一对一的唯一索引，按实体现在的关系建，和新建的库一样。引用的表不用自己先建，全部迁移跑完时一定有。迁移里要往它写数据的，先调用 `executor.ensureSchema([Folder])`。

PGlite 要等全部迁移跑完才建外键约束，在那之前删掉被引用的行不会级联，要自己先把引用它的行改空或者删掉。

**全部迁移跑完时，这一列里的每个值都要在对端找得到。** 找不到就报错，写明哪个实体、哪一列、有几行，库停在升级之前。普通字段后来改成了关系的，要留意跳过几版直接升级的用户：旧迁移当时填的值也受这个检查，要在后来的迁移里把被引用的行写好，或者把找不到的改成空。

**外键列改名时**，把当初补列的旧迁移改成直接用新列名，改名那条先查旧列还在不在，在才改。不这样做，跳过几版的用户的库里没有这条外键约束。

属于复合外键的列，`addColumn` 只补列。旧库里没有这条外键约束，指向不存在的行也存得进去，要由应用自己检查。

### 手写 `ALTER TABLE`

补列优先用 `addColumn`，下面这些它都会替你做。`AiaoRxColumnDriftError` 给的语句不照报错那台设备的情况写，抄进迁移后在每台设备上都适用，但不论照抄还是自己写，都要注意：

- **先查表和列在不在**，写法见[直接改列名](#直接改列名)的示例。有的用户跳过了引入这个实体的那一版，库里还没有表；有的库是在已经带这一列的版本上新建的。不查的话，这些用户的库打不开，而你用自己的旧库测不出来。
- **外键引用的是别的实体**，先调用 `executor.ensureSchema([Folder])`，不管那个实体是不是这一版才加的：有的用户跳过了加它的那一版，库里还没有它的表；表已经有时，这一句什么也不做。报错里这样的列带着 `requiresTable`。
- **改完表，先调用一次 `executor.ensureSchema([Note])`，再写这张表**。触发器按新结构重建之后，回填才进变更日志。
- **PGlite 上改表之前先执行 `SET CONSTRAINTS ALL IMMEDIATE`，改完用 `SET CONSTRAINTS ALL DEFERRED` 还原**。前面的迁移写过外键时，不加这句改不了表。报错给的语句里已经带上了。
- **默认值是当前时间的列，PGlite 上分两句写**：先加没有默认值的列，再设默认值。写成一句 `ADD COLUMN … DEFAULT now()`，全部旧行都会填上升级那一刻的时间。SQLite 系列只要前一句，它加列时不收这种默认值：用实体保存时平台会填，直接写 SQL 新增的行要自己写上这一列。
- **唯一字段不要手写**，报错也不给它的语句。表后来又改过名的话，跳过几版的用户的库里会缺唯一索引，也不报错。把删掉的列再加回来也一样。

PGlite 上加一个默认值是当前时间的列：

```typescript
await executor.query('SET CONSTRAINTS ALL IMMEDIATE');
await executor.query(`ALTER TABLE ${table} ADD COLUMN "seenAt" timestamptz`);
await executor.query(`ALTER TABLE ${table} ALTER COLUMN "seenAt" SET DEFAULT CURRENT_TIMESTAMP`);
await executor.query('SET CONSTRAINTS ALL DEFERRED');
await executor.ensureSchema([Note]);
```

### 重建管不到的事

迁移跑完，连接接着按新结构重建变更触发器，之后新列的改动照常进变更日志，能同步，也能撤销。0.0.31 及更早的版本不重建：新列的改动写进了表，却不进变更日志，也不报错。用那些版本手写加过列的库，升级后第一次打开时重建一次。

有三件事重建管不到：

- **手写 `ALTER TABLE` 之后直接回填的值不进变更日志。** 远端和其他设备拿不到这些值。只在本机用、但用了分支的应用也会丢值：建分支之后新建的行，切走再切回来，回填的值就空了。用 `addColumn` 补列没有这个问题，它补完就重建触发器；手写的，回填之前先调用 `executor.ensureSchema([Note])`。
- **漏记的改动不会自己补上。** 把那一列改成别的值保存，再改回来保存，下一次推送就会带上它。原值再保存一遍不算改动。
- **不要再用旧版本打开同一个库。** 新列可空或有默认值时，旧版本能照常读写，新列的值也还在；新列在表里是必填又没有默认值时（新版本新建的库就是这样），旧版本连新增都会失败。旧版本打开库、切换分支、拉取到改动时（SQLite 系还包括批量写入），会按旧结构改写触发器。改写之后，新列的改动不进变更日志；停在分支上来回切换，新列的值还会丢。旧版本关掉之后，新版本下一次打开会重建。有一种情况例外：旧标签页一直开着，在新版本打开之后才改写，这时新版本重新打开也不重建，要等它自己切换一次分支，或拉取到一次改动（SQLite 系批量写入一次也行）。所以发版时要让旧标签页先退出，见[发布顺序](#发布顺序)里的旧 bundle 门禁。

## 连接之后给新列回填

迁移里的回填只记在库停着的那条分支上，别的分支切过去仍是空的。用了分支的应用，等 `connect()` 完成后再回填，每条分支都切过去各写一次。例如给 `Note` 加了可空的 `heading`，用原来的 `title` 填上：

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

它会来回切分支，放在应用显示数据之前跑。中途关掉了，下次打开再跑一遍就行。分支被[可写检出位](../plugins/rx-plugin-working-tree/README.md)占着时，`switchBranch()` 会抛 `WorktreeBranchHeldError`：可空字段到那个检出位里去填；必填字段先用 `checkouts.remove(id)` 关掉它，没提交的改动会留在分支上，填完再开。没装历史插件的应用没有分支，也没有 `versionManager`，只要中间那段循环。

迁移里已经填成同一个值的，再存原值不算改动，不会进变更日志：先改成别的值保存，再改回来保存，同样每条分支各做一次。

## 在迁移里改名、删列

**直接改列名只适合没有分支、也不同步的库。** 已经记下的变更日志仍用旧列名：

- 用了分支的，切走再切回来，建分支之后新建的行拿不到新列的值。列必填时切不回来，列可空时值变空。
- 要同步的，还没推送的改动推出去仍是旧列名。

这两种应用不要改列名，分三步走：

1. 给实体加一个可空的新字段，旧字段留着，连接时自动补列。旧字段必填的，新建时两个都要写。
2. [连接之后给新列回填](#连接之后给新列回填)，每条分支各写一次。
3. 旧列可以一直留着。要删，先确认没有用户会从第 1 步之前的版本直接升上来：那样加列和删列在一次连接里跑完，旧值来不及写进新列就没了。远端的旧列再晚一步删，还没推送的旧改动仍带着它。

### 删列

实体去掉字段之后，表里的旧列用 `dropColumn` 删，SQLite 系列与 PGlite 写法一样：

```typescript
{
  name: '0003-drop-note-title',
  async up(executor) {
    await executor.dropColumn(Note, 'title');
  },
  async down() {}
}
```

- 第二个参数是数据库里的列名：字段写了 `columnName` 的写它，关系写外键列名。没有这一列、表还没建时什么都不做，返回 `false`。跳过几版直接升级、表是这次才建的，后来的版本又声明了同名字段时也一样：那一列是新字段的，不删。
- **用 `exportCommits()` / `importCommits()` 交换提交的应用不要删列**，实体里也要留着这个字段的声明，否则全新的设备会一直导入不了历史，见[从交换提交的应用里去掉字段](../plugins/rx-plugin-working-tree/README.md#从交换提交的应用里去掉字段)。
- **不要手写 `DROP COLUMN`，也不要把某个库里的 `DROP INDEX` 抄进迁移。** 用到这一列的索引和触发器，每台设备上可能都不一样。`dropColumn` 在每台设备上现查，用到这一列的索引、平台自己的触发器一起删掉，再按新结构重建变更触发器，后面的写入照常进变更日志。
- 删掉的索引里，实体还用同一个名字声明着的，等全部迁移跑完按现在的声明建回来，唯一性不会丢。例如唯一索引 `pair` 原来管 `title`、`legacy` 两列，现在只管 `title`。剩下的列里已经有重复的值时建不回来，`connect()` 报错，写明实体、索引和重复的组数，整个升级回滚，旧列还在。在这条迁移里先把重复的值改好，再删列。
- 用着这一列的索引里，写了 `where`、`expression`、`method` 或 `dialects` 的不会自动建回来。实体还声明着的，在同一条迁移里删列之后自己建，不建的话 `connect()` 抛 `AiaoRxConstraintDriftError`，整个升级回滚。
- **应用自己的触发器要先删掉，删完列再建回来**，SQLite 系列上还有视图。写法见下面的[应用自己的触发器](#应用自己的触发器)。
- **PGlite 上，这张表自己的复合外键（`foreignKeys`）用着这一列的，会跟着列一起删掉。** 实体还声明着的，平台不会替你建回来：在同一条迁移里，`dropColumn` 返回 `true` 时，紧接着给引用的几列建好唯一索引，再用 `ALTER TABLE … ADD CONSTRAINT` 建外键。返回 `false` 时不要建：表还没有，或者是这次升级刚建的，外键已经在了，再建会报错。没有建回来的，`connect()` 报错，给出要写的语句，整个升级回滚。
- **删不掉时 `connect()` 报错，整个升级回滚。** 别的表的外键还引用着它、应用自己的触发器或视图没有先删掉的，报错会点名；生成列用着的也删不掉；SQLite 系列还删不掉复合外键用着的列，和建表时就带着取值检查的列（布尔、枚举、JSON、数组）。处理办法见[表的列与实体对不上时](#表的列与实体对不上时)。
- 表按实体现在的名字找。后来的迁移才把表改成这个名字的，从更早的版本直接升级时这里找不到旧表，`connect()` 报错并点名这条迁移，整个升级回滚。不替你补着删：这条迁移里搬旧值的语句也跳过去了，删掉旧值就没了。改法见上面的[补列的同时回填](#补列的同时回填)，在这条旧迁移的开头先把旧表改成现在的名字。
- 实体停用之后，迁移里用到的实体类要留着。

### 应用自己的触发器

你自己写的触发器，只要建在这张表上，或者语句里提到这张表、这一列，`dropColumn` 就不删列，报错点名它，不管它用没用到这一列。SQLite 系列上，提到它们的视图也一样。在同一条迁移里先删掉，删完列再照新的结构建回来：

```typescript
{
  name: '0004-drop-note-title',
  async up(executor) {
    const table = executor.tableRef(Note); // "app$note"
    const { rows } = await executor.query('SELECT name FROM pragma_table_info(?)', [table.slice(1, -1)]);
    if (rows.length === 0) return; // 表还没有
    await executor.query('DROP TRIGGER IF EXISTS "note_audit"');
    await executor.dropColumn(Note, 'title');
    await executor.query(`
      CREATE TRIGGER "note_audit" AFTER DELETE ON "app$note"
      BEGIN INSERT INTO "audit" ("note_id") VALUES (OLD."id"); END
    `);
  },
  async down() {}
}
```

SQLite 系列上，删掉视图，它上面的 `INSTEAD OF` 触发器也跟着没了，要一起建回来。

PGlite 上，删触发器要带上表名：`DROP TRIGGER IF EXISTS "note_audit" ON "app"."note"`，查表在不在的写法见[直接改列名](#直接改列名)。触发器的函数用着这一列的，在同一条迁移里用 `CREATE OR REPLACE FUNCTION` 一起改掉：建回来的触发器 `connect()` 不查，没改的话，之后触发它的写入都会失败。

平台自己的触发器不用管，搜索插件的也是。

有两种看不到，要自己检查：触发器的函数再去调用的函数；建在别的表上、用 `TG_TABLE_NAME` 这类办法拼出表名的。

**加列也会影响触发器，`connect()` 不报错。** 用 `*` 抄整行的，例如 `INSERT INTO archive SELECT * …`，表多了一列就对不上，之后触发它的写入都会失败。写明列名就没有这个问题。

### 直接改列名

改名没有对应的方法，要手写，并且先删变更触发器。迁移运行时，表上还挂着按旧结构生成的触发器，连接要等全部迁移跑完才重建。PGlite 上不删的话，改名之后同一次 `connect()` 里再写这张表就会失败，写在同一条迁移里、写在后面的迁移里都一样；SQLite 系列上不删的话，后面的写入会按旧字段名记进变更日志。

SQLite 系列上每张表三个触发器，名字是 `<物理表名>_insert`、`<物理表名>_update`、`<物理表名>_delete`：

```typescript
{
  name: '0003-rename-note-title',
  async up(executor) {
    const table = executor.tableRef(Note); // "app$note"
    const { rows } = await executor.query('SELECT name FROM pragma_table_info(?)', [table.slice(1, -1)]);
    if (!rows.some(([name]) => name === 'title')) return; // 表还没有、已经改过，或者表后来改了名
    for (const event of ['insert', 'update', 'delete']) {
      await executor.query(`DROP TRIGGER IF EXISTS "app$note_${event}"`);
    }
    await executor.query(`ALTER TABLE ${table} RENAME COLUMN "title" TO "heading"`);
  },
  async down() {}
}
```

PGlite 上每张表一个，名字是 `<表名>_change_trigger`：

```typescript
{
  name: '0003-rename-note-title',
  async up(executor) {
    const table = executor.tableRef(Note); // "app"."note"
    const { rows } = await executor.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'app' AND table_name = 'note' AND column_name = 'title'`
    );
    if (rows.length === 0) return; // 表还没有、已经改过，或者表后来改了名
    await executor.query('SET CONSTRAINTS ALL IMMEDIATE'); // 前面的迁移写过这张表时，不加这句改不了表
    await executor.query(`DROP TRIGGER IF EXISTS "note_change_trigger" ON ${table}`);
    await executor.query(`ALTER TABLE ${table} RENAME COLUMN "title" TO "heading"`);
    await executor.query('SET CONSTRAINTS ALL DEFERRED'); // 还给后面的迁移：先写子行、再写父行仍然可以
  },
  async down() {}
}
```

**改名之前，新列也要查。** 表是这次升级里 `ensureSchema` 刚建的话，新列一开始就在，改名会重名，`connect()` 报错。两列都在时，先把旧列的值写进新列，再用 `dropColumn` 删旧列。

**列上有索引时**，唯一字段的旧索引仍带着旧字段名，新名字的索引会在迁移跑完后建好，两个都在也不影响使用。以后再加字段、关系，用回旧名字时，平台补列会先让旧索引、旧外键约束让出名字，改过名的字段照样唯一、照样引用得上。有两种情况会报错：

- 名字让不开：它是另一张表的唯一索引；占着它的是带条件、按表达式建的唯一索引；PGlite 上还有一种，旧索引正被别的表的外键靠着。报错会点名。
- 旧索引管着的那几列，现在只由一个归一化（`normalized`，不分大小写、空值也算相同）的唯一索引管着，它还没有建，而旧数据里有按它算重复的值。报错写明实体、索引和重复的组数，在迁移里先把重复的值改好，或者给新加的字段换一个名字。PGlite 上还有一种：那几列现在只由字段自己的 `unique` 管着，它不管末尾的空格，旧数据里有只差末尾空格的值。

想把旧索引删掉的，它在 SQLite 系列上叫 `idx_<物理表名>_<字段名>`，例如 `"idx_app$note_title"`；在 PGlite 上叫 `idx_<命名空间>_<表名>_<字段名>`，例如 `"app"."idx_app_note_title"`。

**触发器用的是建它时的表名。** 表在迁移里改过名、之后还没有用 0.0.32 或更新的版本打开过的，触发器仍叫旧表名。这时新旧两个名字都要 `DROP TRIGGER IF EXISTS`。只删新名字的，之后的迁移再写这张表时，PGlite 报错、升级失败，重试也一样；SQLite 系列不报错，但这些改动记在旧的实体名、字段名下，推不出去。`dropColumn` 不受影响，它按触发器的内容找。

删掉触发器之后，这次迁移里对这张表的写入不进变更日志。改完表再调用一次 `executor.ensureSchema([Note])`，触发器就按新结构建回来，后面的写入照常记录。

### 换字段的类型

当成加一个新字段来做：给新类型另起一个字段名，设成可空，旧字段留着，[连接之后](#连接之后给新列回填)每条分支各换算一次。旧列以后要不要删，看[本节开头](#在迁移里改名删列)的第 3 步。不要沿用原来的字段名，只换 `columnName` 也不行：变更日志按字段名记着旧类型的值，切换分支、恢复删掉的行时会把它写进新列。PGlite 会报错，切不过去；SQLite 系列读出来的还是旧类型的值。

### 必填改成可空

已经发布过的必填字段改成可空（`nullable: true`），要在同一版里加一条迁移，把旧库里的这一列也放开。平台不改旧列的约束：在必填的那一版上建的库，这一列一直是非空的。`connect()` 不报错，之后才出问题：

- 在这些设备上，新建时不填这个字段，或者把它清空，`save()` 会报数据库的非空约束错误。
- 应用要同步的，别的设备把它留空或者清空之后，这些设备的 `pull()`、`sync()` 每次都失败。**这一轮拉取的内容全部不写，别的实体也一样**，之后什么都拉不下来。单独调用 `push()` 仍能把本机的改动推上去。

已经发布了可空的那一版、有设备卡住了的，再发一版带上这条迁移就行：设备升级之后接着拉取，没推送的改动还在，迁移本身不进变更日志。

PGlite 直接放开：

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
    const { rows } = await executor.query(
      `SELECT type, dflt_value FROM pragma_table_info(?) WHERE name = 'level' AND "notnull" = 1`,
      [table.slice(1, -1)]
    );
    if (rows.length === 0) return; // 表还没有，或者这一列已经可空
    const [type, value] = rows[0];
    for (const event of ['insert', 'update', 'delete']) {
      await executor.query(`DROP TRIGGER IF EXISTS "app$note_${event}"`);
    }
    const byDefault = value === null ? '' : ` DEFAULT ${value}`;
    await executor.query(`ALTER TABLE ${table} ADD COLUMN "level_next" ${type}${byDefault}`);
    await executor.query(`UPDATE ${table} SET "level_next" = "level"`);
    await executor.dropColumn(Note, 'level');
    await executor.query(`ALTER TABLE ${table} RENAME COLUMN "level_next" TO "level"`);
    await executor.ensureSchema([Note]);
  },
  async down() {}
}
```

换成新列的写法要留意：

- **布尔、枚举、JSON、数组**：换不了，`DROP COLUMN` 会报错，整个升级回滚，旧数据不动。要同步的应用先调用 `push()` 推完本机的改动，再换一个 `dbName` 重新拉取。
- **关系的外键列**：`ADD COLUMN` 那一句末尾要按关系的声明补上 `REFERENCES "app$todo"("id")`，声明了 `onDelete`、`onUpdate` 的也写上。漏了不报错，但外键约束就没有了。
- **表改过名的**：删触发器时要留意旧表名，见[直接改列名](#直接改列名)。
- **有你自己的触发器、视图的**：开头先删掉，等 `RENAME COLUMN` 之后再建回来，见[应用自己的触发器](#应用自己的触发器)。

三种写法都一样：远端的这一列要先允许为空，再发布客户端。还在用旧版本的设备，拉取到空值同样会卡住，升级到带着迁移的版本才恢复。

字段改成可空的同时加了常量默认值、旧列上没有的，也要把默认值写到列上，重放加字段之前的旧记录时才和新装的设备一致。以默认值 `normal` 为例，PGlite 在放开之后再执行一句 `ALTER TABLE … ALTER COLUMN "level" SET DEFAULT 'normal'`；SQLite 不能给已有的列加默认值，3.53 及以上也用换成新列的写法，把 `byDefault` 直接写成 `" DEFAULT 'normal'"`，查询里的 `"notnull" = 1` 换成 `dflt_value IS NULL`：用 `addColumn` 补出来的列本来就可空，也没有这个默认值。

不能让还没升级的设备卡住的，不要改这个字段，另起一个可空的新字段，要赶在可空的那一版发布之前：

1. 旧字段保持必填，给它一个常量默认值，应用不用再填它。
2. 新字段设成可空，连接时自动补列，[连接之后](#连接之后给新列回填)每条分支各把旧值搬过来一次。应用以后只读写新字段。

新字段留空、清空，没升级的设备都能照常拉取，它们看到的旧字段是那个默认值。旧列以后要不要删，看[本节开头](#在迁移里改名删列)的第 3 步。

### 全文搜索的字段

删掉或改名的是全文搜索的字段时，搜索插件的索引和安装记录也要处理。改表之前先把它们连同触发器一起删掉，语句见[搜索插件](../plugins/rx-plugin-search/README.md#schema-漂移处理)，索引在连接时按新的字段重新建好。不删的话：

- 删列：`dropColumn` 会摘掉用着这一列的搜索触发器，旧的索引和安装记录还留着。
- 改名：PGlite 上改完之后写这张表会失败。
- 只要实体还有 `searchable` 字段，两种后端都会在连接时抛 `SearchSchemaMismatchError`。

### 发版前试一次

逐版升级测不出触发器的问题：每打开一次，触发器就按当时的结构重建一次。跳过几个版本的用户，全部迁移在一次 `connect()` 里跑完，才会碰到。发版前拿还有人在用的最早版本建一个库，直接用新版本打开试一次；用了分支的，再切走、切回来看一遍值在不在。

## 命名与顺序建议

- 用零填充的数字前缀（`0001-`、`0002-`）保证字典序即执行序。
- `name` 一旦发布不要修改 —— 改名会被视为新迁移而重复执行。
- `up()` 只经 `executor` 改这个库。失败时整体回滚后会重跑，发请求一类回滚不掉的事不要放在里面。

## 注意事项

1. 迁移运行时，库里只有旧版本留下的表和列。要写新字段，先用 `executor.addColumn()` 补上它；要写新实体，先用 `executor.ensureSchema([X])` 建表。
2. 迁移记录持久化在本地库中，卸载/清空数据库会重置迁移历史。
3. 复杂结构变更（重命名字段、拆表）建议：新增字段 → 回填 → 逐步淘汰旧字段，分几个版本完成，步骤见[在迁移里改名、删列](#在迁移里改名删列)。
4. 不要只把已经发布过的必填字段改成可空：旧库里的列仍是非空的，要在同一版里用迁移放开，见[必填改成可空](#必填改成可空)。

## 参考

- [适配器切换与数据迁移](./adapters.md)
- [v0 → 1.0 升级](./v1.md)
