# CommitImportResult

```ts
type CommitImportResult =
  | {
      appliedCount: number;
      headCommitId: string | null;
      headRevision: number;
      importedCount: number;
      ok: true;
    }
  | {
      conflict: CommitConflict;
      ok: false;
      reason: 'conflict';
    }
  | {
      ok: false;
      reason: 'not_main_checkout';
    }
  | {
      ok: false;
      reason: 'dirty_working_tree';
    }
  | {
      commitId: string | null;
      ok: false;
      problem: CommitImportBatchProblem;
      reason: 'invalid_batch';
    }
  | {
      commitId: string;
      entity: string;
      namespace: string;
      ok: false;
      problem: CommitImportEntityProblem;
      reason: 'unsupported_entity';
    }
  | {
      commitId: string;
      ok: false;
      reason: 'fingerprint_mismatch';
    }
  | {
      commitId: string;
      ok: false;
      reason: 'commit_id_conflict';
    }
  | {
      commitId: string;
      ok: false;
      parentId: string;
      reason: 'missing_parent';
    }
  | {
      headCommitId: string | null;
      ok: false;
      reason: 'not_fast_forward';
    }
  | {
      commitId: string;
      entity: string;
      entityId: string;
      namespace: string;
      ok: false;
      operation: CommitChangeUnitOperation;
      reason: 'precondition_mismatch';
      unitId: string;
    };
```

Defined in: [rx-plugin-working-tree/src/working-tree/import-command.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/import-command.ts#L135)

一次 `importCommits()` 的结果。

## Union Members

### Type Literal

```ts
{
  appliedCount: number;
  headCommitId: string | null;
  headRevision: number;
  importedCount: number;
  ok: true;
}
```

#### appliedCount

```ts
readonly appliedCount: number;
```

分支头越过的提交数，即 ChangeSet 被叠到业务表上的提交数；侧枝提交不算

#### headCommitId

```ts
readonly headCommitId: string | null;
```

导入之后的分支头

#### headRevision

```ts
readonly headRevision: number;
```

导入之后的 HEAD 修订号；快进了一次就加一，no-op 时是原值

#### importedCount

```ts
readonly importedCount: number;
```

本次新写入的提交节点数；已在本库的不算

#### ok

```ts
readonly ok: true;
```

导入已落库（或是一次 no-op）：业务表等于 `headCommitId` 的数据，工作树 clean

---

### Type Literal

```ts
{
  conflict: CommitConflict;
  ok: false;
  reason: 'conflict';
}
```

#### conflict

```ts
readonly conflict: CommitConflict;
```

诊断值；**不入库**

#### ok

```ts
readonly ok: false;
```

三个捕获位中有一个对不上，或 HEAD 那条 CAS 没命中

#### reason

```ts
readonly reason: "conflict";
```

判别位

---

### Type Literal

```ts
{
  ok: false;
  reason: 'not_main_checkout';
}
```

#### ok

```ts
readonly ok: false;
```

挂在可写检出位上；只在主检出位导入

#### reason

```ts
readonly reason: "not_main_checkout";
```

判别位

---

### Type Literal

```ts
{
  ok: false;
  reason: 'dirty_working_tree';
}
```

#### ok

```ts
readonly ok: false;
```

工作树里有未提交条目，或有未结束的恢复会话；先 commit 或 discard

#### reason

```ts
readonly reason: "dirty_working_tree";
```

判别位

---

### Type Literal

```ts
{
  commitId: string | null;
  ok: false;
  problem: CommitImportBatchProblem;
  reason: 'invalid_batch';
}
```

#### commitId

```ts
readonly commitId: string | null;
```

出毛病的那个提交；`empty_batch` 与认不出 id 的记录为 `null`

#### ok

```ts
readonly ok: false;
```

批次形状不对，见 [CommitImportBatchProblem](/api/rx-plugin-working-tree/type-aliases/CommitImportBatchProblem.md)

#### problem

```ts
readonly problem: CommitImportBatchProblem;
```

哪一种毛病

#### reason

```ts
readonly reason: "invalid_batch";
```

判别位

---

### Type Literal

```ts
{
  commitId: string;
  entity: string;
  namespace: string;
  ok: false;
  problem: CommitImportEntityProblem;
  reason: 'unsupported_entity';
}
```

#### commitId

```ts
readonly commitId: string;
```

那个单元所在的提交

#### entity

```ts
readonly entity: string;
```

实体名

#### namespace

```ts
readonly namespace: string;
```

实体命名空间

#### ok

```ts
readonly ok: false;
```

有单元指向一个不能导入的实体，见 [CommitImportEntityProblem](/api/rx-plugin-working-tree/type-aliases/CommitImportEntityProblem.md)

#### problem

```ts
readonly problem: CommitImportEntityProblem;
```

哪一种不能

#### reason

```ts
readonly reason: "unsupported_entity";
```

判别位

---

### Type Literal

```ts
{
  commitId: string;
  ok: false;
  reason: 'fingerprint_mismatch';
}
```

#### commitId

```ts
readonly commitId: string;
```

指纹不符的那个提交

#### ok

```ts
readonly ok: false;
```

按内容复算的指纹与记录声明的 `contentFingerprint` 不符

#### reason

```ts
readonly reason: "fingerprint_mismatch";
```

判别位

---

### Type Literal

```ts
{
  commitId: string;
  ok: false;
  reason: 'commit_id_conflict';
}
```

#### commitId

```ts
readonly commitId: string;
```

撞上的那个 id

#### ok

```ts
readonly ok: false;
```

本库已有同 id 的提交，内容指纹却不同

#### reason

```ts
readonly reason: "commit_id_conflict";
```

判别位

---

### Type Literal

```ts
{
  commitId: string;
  ok: false;
  parentId: string;
  reason: 'missing_parent';
}
```

#### commitId

```ts
readonly commitId: string;
```

缺父的那个提交

#### ok

```ts
readonly ok: false;
```

某个提交的父既不在本库、也不在批次里排在它前面

#### parentId

```ts
readonly parentId: string;
```

缺的那个父

#### reason

```ts
readonly reason: "missing_parent";
```

判别位

---

### Type Literal

```ts
{
  headCommitId: string | null;
  ok: false;
  reason: 'not_fast_forward';
}
```

#### headCommitId

```ts
readonly headCommitId: string | null;
```

当前分支此刻的头

#### ok

```ts
readonly ok: false;
```

当前头不在新头的第一父链上，且当前分支不是空分支

#### reason

```ts
readonly reason: "not_fast_forward";
```

判别位

---

### Type Literal

```ts
{
  commitId: string;
  entity: string;
  entityId: string;
  namespace: string;
  ok: false;
  operation: CommitChangeUnitOperation;
  reason: 'precondition_mismatch';
  unitId: string;
}
```

#### commitId

```ts
readonly commitId: string;
```

那个单元所在的提交

#### entity

```ts
readonly entity: string;
```

实体名

#### entityId

```ts
readonly entityId: string;
```

行的主键；只有身份，不带任何字段值

#### namespace

```ts
readonly namespace: string;
```

实体命名空间

#### ok

```ts
readonly ok: false;
```

某个要叠到业务表上的单元，它写之前的那一行与叠到它时的业务行对不上：插入时这一行已经在，修改 / 删除时这一行不在、
或 `inversePatch` 覆盖的跟踪业务列与当前值不同——服务端的增量不是相对本机这份数据算的

#### operation

```ts
readonly operation: CommitChangeUnitOperation;
```

单元的操作

#### reason

```ts
readonly reason: "precondition_mismatch";
```

判别位

#### unitId

```ts
readonly unitId: string;
```

那个单元

## Remarks

判别位是 `ok` 与 `reason`，被拒的每一种都是**返回值**而不是异常：调用本身成功了，结论是「这批不能收」——
与 `restore()` 的被拒出口同一个口径。被拒时持久状态零变化。

成功出口里，`importedCount: 0` 加 `appliedCount: 0` 就是什么都没做的 no-op（同一批再导入一次），不另立布尔位。
