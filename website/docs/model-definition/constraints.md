# 存储约束

实体元数据可以声明三类存储约束。它们写进建表 DDL，由数据库在每次写入时检查——不管写入来自仓储、批量 `mutations`、undo / redo 还是同步拉取：

- **CHECK**：`checks`，或属性上的 `check`
- **条件唯一**：索引的 `where`
- **区间排他**：`exclusions`

SQLite family 与 PGlite 的行为一致，违约时抛同一个错误类。远端适配器（supabase / http）不掌控 DDL：主存储在远端的实体声明了约束，`connect()` 直接报错；「本地 + 远端同步」的实体由本地适配器承担约束。

## CHECK

规则写法复用查询的 `RuleGroup`（`combinator` + `rules`），收窄为只看单行的子集，另外多一个字段对字段比较 `ref`：

```ts
import { Entity, EntityBase, PropertyType } from '@aiao/rx';

@Entity({
  name: 'Line',
  properties: [
    // 属性级语法糖：编译成名为 qty 的实体级 CHECK
    { name: 'qty', type: PropertyType.integer, nullable: true, check: { operator: '>', value: 0 } },
    { name: 'qtyFormula', type: PropertyType.string, nullable: true },
    { name: 'unitFrom', type: PropertyType.integer, nullable: true },
    { name: 'unitTo', type: PropertyType.integer, nullable: true }
  ],
  checks: [
    {
      name: 'qty_xor_formula', // qty 与 qtyFormula 恰好一项有值
      rule: {
        combinator: 'or',
        rules: [
          {
            combinator: 'and',
            rules: [
              { field: 'qty', operator: 'notNull' },
              { field: 'qtyFormula', operator: 'null' }
            ]
          },
          {
            combinator: 'and',
            rules: [
              { field: 'qty', operator: 'null' },
              { field: 'qtyFormula', operator: 'notNull' }
            ]
          }
        ]
      }
    },
    {
      name: 'unit_range', // 字段对字段：下界 ≤ 上界
      rule: { combinator: 'and', rules: [{ field: 'unitFrom', operator: '<=', ref: 'unitTo' }] }
    }
  ]
})
export class Line extends EntityBase {}
```

- 操作符只有 `=` `!=` `<` `>` `<=` `>=` `in` `notIn` `between` `notBetween` `null` `notNull`；`contains` / `startsWith` / `exists`、关系路径、JSON / 键值 / 二进制 / 加密列在声明期就报错。
- **NULL 按 SQL 三值逻辑放行**：`unitFrom <= unitTo` 遇到 NULL 结果未知，CHECK 通过。要拒绝 NULL 请显式加 `notNull`。
- `integer` 列的字面量不能超出 32 位整数值域（PG 把它建成 `integer`），需要更大值域请把列声明为 `bigint`。
- `uuid` 列的字面量要写小写、带连字符的规范形态（如 `'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'`）：PG 建表时按 uuid 解析字面量，SQLite 只比文本，大写或不带连字符的写法两边结果不一致，声明期就报错。
- 违约抛 `AiaoRxCheckViolationError`，带实体名、约束名和这次写入的冲突列值。

## 条件唯一

给唯一索引加 `where`，只对满足条件的行生效：

```ts
@Entity({
  name: 'ItemRevision',
  properties: [
    { name: 'itemId', type: PropertyType.uuid },
    { name: 'state', type: PropertyType.string }
  ],
  indexes: [
    {
      name: 'released_item', // 同一物料至多一个已发布修订，草稿不受限
      properties: ['itemId'],
      unique: true,
      where: { combinator: 'and', rules: [{ field: 'state', operator: '=', value: 'released' }] }
    }
  ]
})
export class ItemRevision extends EntityBase {}
```

- `where` 与 CHECK 用同一套规则写法和同一组操作符；只能配 `unique: true`，普通索引带 `where` 在声明期报错。
- 违约与普通唯一冲突是同一种错误：抛 `AiaoRxUniqueViolationError`，带命名空间、实体名和约束涉及的全部字段 `fields`（外键写作 `${关系名}Id`）。
- 主键重复（含撞上包含主键的唯一索引），以及用表达式、生成列、`method` 或 `dialects` 声明的唯一索引，抛的仍是数据库的原始错误（PG `23505` / SQLite `UNIQUE constraint failed`）；直接执行 SQL 也一样。
- 一次写入同时撞上多条约束时，数据库只报一条，先报哪条两个后端不同：例如把同一条记录原样再插一次，PG 报主键，SQLite 报它的唯一字段。

### 唯一值换手

几条记录之间交接同一个唯一值，叫换手：改名后用旧名新建一条，几条接力改名，两条互换取值。切换分支、合并、撤销重做、导入与恢复提交、拉取都按「先让出、后接手」的次序写，终态没有重复，就写得进去；互换时在同一笔事务里先拆掉那一条唯一索引，写完按原定义重建。索引被复合外键引用、拆不得的，先让其中一条占一个临时值，再写成最终的值。下面几种例外：

- **互换的那条索引被复合外键引用，临时值又占不了：** 整批不写，抛 `AiaoRxUniqueHandoverError`，消息写明表、索引和记录。有这几种情况：
  - 几列都给不出临时值，例如都是枚举或布尔，或者 CHECK 不收临时值；
  - 给得出临时值的那一列还在另一条被引用的唯一索引里，那条索引上的值这次又不变；
  - 互换的几条里有要删掉的；
  - 外键引用的是同一张表，例如部门按编号记上级；
  - 跟着它们改的别的记录过不了自己的约束，例如下级的 CHECK 不收临时值；
  - 同一批里又有下级挂到换了手的编号上，看不出它该跟着原来的上级，还是挂到接手编号的那一条下面。本机连着做的改动看得出；拉取过、撤销过、一次撤销或重做好几步，或者合并时当前分支在分叉之后也改过，就可能看不出；
  - 在 PGlite 上，还有别的记录用 `onUpdate: RESTRICT` 引用着它们原来的值。SQLite 没有这一种。
- **真有重复：** 整批不写。普通的唯一索引抛 `AiaoRxUniqueViolationError`；用表达式、生成列、`method` 或 `dialects` 声明的，抛的也是 `AiaoRxUniqueHandoverError`，数据库的原始错误在 `cause` 里。改掉重复的值就写得进去。
- **照次序写会带歪别的记录：** 不是互换，但几条记录换了被引用的值，数据库的级联会把别的记录挂错或一起删掉。平台写完会核对，发现不对就退回重写；外键引用的是同一张表，或者要接手的值还由一条等下级离开才能删的记录占着，重写也写不对，就整批不写，抛 `AiaoRxUniqueHandoverError`。例如部门改了编号，又把旧编号给了它的上级。避开办法与上面第一种相同。接力改名时看不出新挂上去的下级该跟着谁的，不报错，它会跟着原来的上级走；这种改动分两次做，先换编号，再挂下级。
- **`saveMany()`：** 只调整先后，不拆索引。同一批里互换，或删掉一条再用它的名字，仍抛 `AiaoRxUniqueViolationError`。删掉再用名字的，分两次保存；互换的，第一次先把其中一条存成临时值，第二次再存成最终的值。

用 `onUpdate: RESTRICT` 引用着的，先让引用它们的记录清空或改挂到别处，写进去之后再改回来。报错里写着是哪条外键。

第一种里其余几种的避开办法：先把涉及的几条都改成临时值并保存，停在这一步去切换、合并或推送，写进去之后再改成最终的值。要推送的，等别的设备都拉到临时值，再推送最终的值。先改回最终的值再切换没有用：重放只看每条记录最后的样子，中间那一步不算。拉取时已经报错的，在改动它们的设备上改成临时值并推送，拉到之后再改成最终的值。在分支上互换、合并回来再推送的，服务端会报 `23505`，也这样先推送一次临时值。

切换分支的，还要让两个分支都改成最终的值。只在一个分支上改，两边的取值仍是互换的，下一次切换还会撞上。按次序做：

1. 在当前分支上把涉及的几条都改成临时值，切到另一个分支；要合并的，这时合并。
2. 在那边改成最终的值。没有合并的，先把这几条改成临时值保存一次。
3. 切回来，也改成最终的值。漏掉这一步，以后再合并会把临时值带过去。

两个分支要各留各的取值时，另建一条分支，在它上面把这几条都改成临时值。以后切换先切到它，再切到要去的分支。

0.0.32 上例外更多：索引被复合外键引用着的互换，以及用表达式、生成列、`method` 或 `dialects` 声明的索引上的互换和一部分接力改名，都会抛 `AiaoRxUniqueHandoverError`。升级到 0.0.33 之后再试一次就写得进去，数据不用改。

导入提交时撞上的，在本机改成临时值不管用，做法见[含互换的提交导入不了](../plugins/rx-plugin-working-tree/README.md#含互换的提交导入不了)。

## 区间排他

「相等列 + 区间维」：相等列全部相等、且**每一维**区间都相交的两行互斥。适合「同一行发生项的有效期不能重叠」这类不变量：

```ts
@Entity({
  name: 'LineOccurrence',
  properties: [
    { name: 'lineId', type: PropertyType.uuid },
    { name: 'effectiveFrom', type: PropertyType.date, nullable: true },
    { name: 'effectiveTo', type: PropertyType.date, nullable: true },
    { name: 'unitFrom', type: PropertyType.integer, nullable: true },
    { name: 'unitTo', type: PropertyType.integer, nullable: true }
  ],
  exclusions: [
    {
      name: 'occurrence_no_overlap',
      equal: ['lineId'],
      ranges: [
        { from: 'effectiveFrom', to: 'effectiveTo', bounds: '[)' }, // 左闭右开：首尾相接不算重叠
        { from: 'unitFrom', to: 'unitTo', bounds: '[]' } // 两端闭合：136 与 137 相邻不算重叠
      ]
    }
  ]
})
export class LineOccurrence extends EntityBase {}
```

- 区间维只接受 `date` / `integer` / `bigint` 列，`bounds` 只能是 `'[)'` 或 `'[]'`。端点为 NULL 即该侧无界。
- `bigint` 的 `'[]'` 维上端点可以取到最大值 `9223372036854775807n`。PGlite 上它与上方无界是同一组取值，违约时 `ranges` 里这一端报 `null`，SQLite family 报原值。
- 起点晚于终点的倒置区间当空区间，不与任何行冲突；要拒绝倒置区间，另加一条 CHECK `from <= to`。
- 相等列可以是实体自身的属性，也可以是关系外键（如 `parentId`）；相等列任一为 NULL 的行不参与冲突。
- 违约抛 `AiaoRxExclusionViolationError`，`ranges` 逐维给出本次写入行（`incoming`）与已有冲突行（`existing`）的区间。
- 检查按行即时进行。同一次 `saveMany` / `mutations`、undo / redo、切换分支里，带区间排他的实体按「删除 → 更新 → 插入」执行，所以「截止旧行 + 新开一行」可以一起保存、一起重放。两行**互换**区间不管什么顺序都要经过重叠，仍会被拒，请经中间值分两步写。
- PGlite 上落成 `EXCLUDE USING gist`，适配器自动装载 `btree_gist` 扩展。Electron 的 PGlite 由主进程创建，需要在 `createRuntime` 里装载 `@electric-sql/pglite/contrib/btree_gist`，可以用 `pgliteServerExtensionRequirementsOf(entities)` 判断要不要装。
- SQLite 上落成插入 / 更新两个触发器，按相等列查找同组行；数据量大时请为相等列另外声明普通索引。

## 已有表与约束漂移

约束名由元数据确定性生成：前缀（`ck_` / `uq_` / `ex_`）+ 表名 + 你给的 `name` + 定义的 8 位哈希。`name` 只允许小写字母开头、由小写字母、数字和下划线组成，整个约束名不能超过 63 字节。声明了约束的实体，表名也只能由字母、数字和下划线组成——约束名要原样出现在违约消息里，空格、冒号、引号会让它被截断。

`connect()` 时会把库里实际的约束和声明比对。**已有表上缺了声明的约束、或多出声明外的约束，都会抛 `AiaoRxConstraintDriftError`**，列出缺失与多余的约束名——框架不替你补建，因为老数据可能本来就违反新约束。在 `migrations` 里补上（迁移排在比对之前执行），再 `connect()` 即可。只改规则不改 `name` 也会换名字，同样按漂移处理。列对不上时抛的是 `AiaoRxColumnDriftError`，见 [Schema 迁移](../migration/schema.md#表的列与实体对不上时)。

SQLite 宿主版本须 ≥ 3.47.0（区间排他的触发器消息要带冲突区间）。声明了任一存储约束而宿主版本更低时，`connect()` 报错并点名实际版本；一项都没声明的应用不受影响。

### 升级：`bigint` `'[]'` 区间维的排他换名

`bigint` 区间维 + `bounds: '[]'` 的排他，PG 表达式在上端点取到 `9223372036854775807n` 时改为按上方无界构造：此前这样的合法行在 PGlite 上没有任何竞争行也写不进去（范围规范化把上界加一，抛 `22003 bigint out of range`）。表达式参与约束名的哈希，所以**含这类区间维的排他换了名**；`date`、`integer` 与 `bigint` 的 `'[)'` 维的排他名字不变。

已有的库（包括从旧归档恢复出来的）升级后 `connect()` 会抛 `AiaoRxConstraintDriftError`：`extra` 里是旧名，`missing` 里是新名。在 `migrations` 里删掉旧的、按新名重建即可（迁移排在漂移比对之前执行）。把示例里的 `LEGACY` 换成漂移错误 `extra` 里的旧约束名；SQLite family 的 `extra` 里是触发器名，去掉 `_i` / `_u` 后缀得到约束名。

PGlite：

```typescript
import {
  compileExclusionConstraint,
  exclusionRangeExpressionPG,
  getEntityMetadata,
  type MigrationType
} from '@aiao/rx';

const LEGACY = 'ex_SerialLedger_serial_no_overlap_<旧哈希>'; // 取自漂移错误的 extra

export const rebuildSerialExclusion: MigrationType = {
  name: '20261110-rebuild-serial-exclusion',
  async up(executor) {
    const metadata = getEntityMetadata(SerialLedger);
    const { name, equal, ranges } = compileExclusionConstraint(
      metadata,
      metadata.exclusionMap.get('serial_no_overlap')!
    );
    const elements = [
      ...equal.map(({ column }) => `"${column}" WITH =`),
      ...ranges.map(range => `${exclusionRangeExpressionPG(range)} WITH &&`)
    ].join(', ');
    const table = executor.tableRef(SerialLedger);
    await executor.query(`ALTER TABLE ${table} DROP CONSTRAINT "${LEGACY}"`);
    await executor.query(`ALTER TABLE ${table} ADD CONSTRAINT "${name}" EXCLUDE USING gist (${elements})`);
  },
  async down() {}
};
```

不要用 `RENAME CONSTRAINT` 代替：名字对上了，漂移检查能通过，但会溢出的旧表达式还留着。旧约束本来就写不进 `to = 最大值` 的行，所以重建时校验已有数据不会失败。

SQLite family（SQLite 没有动态 SQL，触发器的 `_i` 与 `_u` 各取回原文、换掉约束名后重建）：

```typescript
import { compileExclusionConstraint, exclusionTriggerNames, getEntityMetadata, type MigrationType } from '@aiao/rx';

const LEGACY = 'ex_SerialLedger_serial_no_overlap_<旧哈希>'; // 取自漂移错误的 extra，去掉 _i / _u 后缀

export const renameSerialExclusionTriggers: MigrationType = {
  name: '20261110-rename-serial-exclusion-triggers',
  async up(executor) {
    const metadata = getEntityMetadata(SerialLedger);
    const { name } = compileExclusionConstraint(metadata, metadata.exclusionMap.get('serial_no_overlap')!);
    for (const trigger of exclusionTriggerNames(LEGACY)) {
      const { rows } = await executor.query(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?`, [
        trigger
      ]);
      await executor.query(`DROP TRIGGER "${trigger}"`);
      await executor.query(String(rows[0][0]).replaceAll(LEGACY, name));
    }
  },
  async down() {}
};
```

每条含 `bigint` `'[]'` 区间维的排他各做一遍。重建之后重新 `connect()`，同一迁移不会重跑。
