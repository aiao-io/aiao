# WorkingTreeWritePreconditions

Defined in: [rx/src/capture/write-preconditions.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L49)

一次写入能带的前置条件

## Remarks

两项都可选，各自独立：只带预期分支的写不核对记录，只带基线的写不核对分支。
`baselines` 以**实体实例**为键：批量写逐条带基线、整批共用一份预期分支；没有基线的那几条只核对分支。

## Properties

### baselines? \{#baselines\}

```ts
readonly baselines?: ReadonlyMap<object, Readonly<Record<string, unknown>>>;
```

Defined in: [rx/src/capture/write-preconditions.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L54)

逐条记录的基线；更新只核对要写的字段，删除核对基线里的全部字段

---

### expectedBranch? \{#expectedbranch\}

```ts
readonly expectedBranch?: WorkingTreeExpectedBranch;
```

Defined in: [rx/src/capture/write-preconditions.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L51)

写入必须落在这条分支、这次激活上；对不上整笔拒绝
