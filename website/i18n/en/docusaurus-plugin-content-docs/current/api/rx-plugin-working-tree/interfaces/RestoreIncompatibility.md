# RestoreIncompatibility

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L122)

首个不兼容节点的稳定描述（FR-050）。

## Remarks

四样缺一不可：没有 `commitId` 用户不知道查哪个节点；没有 `direction` 不知道该看 `patch`
还是 `inversePatch`；没有 `namespace` / `entity` 不知道是哪张表；没有 `manifest` 不知道
该升客户端还是该降数据。

**不带 patch 内容。** 这个对象会进日志与上报，而 patch 里可能躺着加密列的密文（FR-043）。

## Properties

### commitId \{#commitid\}

```ts
readonly commitId: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L124)

重放顺序上**第一个**不兼容的 commit id

---

### direction \{#direction\}

```ts
readonly direction: "reverse";
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L127)

这一步的重放方向，见 [RestoreReplayDirection](/api/rx-plugin-working-tree/type-aliases/RestoreReplayDirection.md)

---

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L133)

该 ChangeSet 的目标实体名

---

### manifest \{#manifest\}

```ts
readonly manifest: RestoreVersionManifest;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L136)

版本 manifest，见 [RestoreVersionManifest](/api/rx-plugin-working-tree/interfaces/RestoreVersionManifest.md)

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:130](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L130)

该 ChangeSet 的目标实体命名空间
