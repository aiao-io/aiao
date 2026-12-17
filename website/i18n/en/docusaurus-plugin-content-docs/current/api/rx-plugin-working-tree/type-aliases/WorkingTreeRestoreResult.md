# WorkingTreeRestoreResult

```ts
type WorkingTreeRestoreResult =
  | {
      ok: true;
      restoredCount: number;
      sessionId: string | null;
      workingTreeRevision: number;
    }
  | {
      conflict: CommitConflict;
      ok: false;
      reason: 'conflict';
    }
  | {
      ok: false;
      reason: 'dirty_working_tree';
    }
  | {
      incompatible: RestoreIncompatibility;
      ok: false;
      reason: 'incompatible_schema';
    }
  | {
      ok: false;
      reason: 'unreachable_target';
    }
  | {
      ok: false;
      reason: 'side_branch_target';
    };
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-command.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-command.ts#L128)

一次 `restore()` 的结果。

## Union Members

### Type Literal

```ts
{
  ok: true;
  restoredCount: number;
  sessionId: string | null;
  workingTreeRevision: number;
}
```

#### ok

```ts
readonly ok: true;
```

本次恢复已落库：业务表是目标的数据；`restoredCount: 0` 时是一次什么都没写的 no-op

#### restoredCount

```ts
readonly restoredCount: number;
```

写进工作树的条目数，即业务表上与 HEAD 不同的行数

#### sessionId

```ts
readonly sessionId: string | null;
```

本次建立的恢复会话 id；no-op 时为 `null`（没建会话）

#### workingTreeRevision

```ts
readonly workingTreeRevision: number;
```

本次调用之后的工作树 revision；no-op 时等于调用前的值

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

诊断值；**不入库**，也没有「清除冲突」的 API

#### ok

```ts
readonly ok: false;
```

三个捕获位对不上，或 CAS 未命中；一个字节都没落地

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
  reason: 'dirty_working_tree';
}
```

#### ok

```ts
readonly ok: false;
```

工作树不干净，本次恢复被拒；持久状态零变化

#### reason

```ts
readonly reason: "dirty_working_tree";
```

判别位

---

### Type Literal

```ts
{
  incompatible: RestoreIncompatibility;
  ok: false;
  reason: 'incompatible_schema';
}
```

#### incompatible

```ts
readonly incompatible: RestoreIncompatibility;
```

首个不兼容节点的稳定描述，**不含 patch 内容**（FR-050、FR-043）

#### ok

```ts
readonly ok: false;
```

重放路径上有本客户端认不出的实体；持久状态零变化

#### reason

```ts
readonly reason: "incompatible_schema";
```

判别位

---

### Type Literal

```ts
{
  ok: false;
  reason: 'unreachable_target';
}
```

#### ok

```ts
readonly ok: false;
```

目标 commit 从当前 HEAD 够不到；持久状态零变化

#### reason

```ts
readonly reason: "unreachable_target";
```

判别位

---

### Type Literal

```ts
{
  ok: false;
  reason: 'side_branch_target';
}
```

#### ok

```ts
readonly ok: false;
```

目标只在合并提交带进来的侧枝上，沿第一父链退不到；持久状态零变化（US-319）

#### reason

```ts
readonly reason: "side_branch_target";
```

判别位

## Remarks

成功出口恰好四个字段，**一个都不多**：调用方想看看「恢复了什么」时，最顺手的实现是把 patch
抄一份挂上来，而那份 patch 里可能躺着加密列的密文（FR-043）。要看内容走 `diff()`，恢复出来的
条目在那里与手写变更同形。

`restoredCount: 0` 加 `sessionId: null` 就是 no-op 的全部含义，不另立一个 `noop` 布尔位——多一位
就多一个会与 `restoredCount` 对不上的地方（FR-042）。
