# RestoreVersionManifest

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L104)

版本 manifest：用户比对「我这边是多少」的那两个值。

## Remarks

两项都取自**当前进程**，不从数据里读回来。版本不匹配时，数据里那个值正是不可信的那一个；
把它报出来只会让用户拿两个来源不明的数字互相印证。

## Properties

### codecVersion \{#codecversion\}

```ts
readonly codecVersion: number;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L106)

当前客户端的 change codec 版本；等于 `RX_CHANGE_CODEC_VERSION`

---

### entityResolved \{#entityresolved\}

```ts
readonly entityResolved: boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/restore-precheck.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/restore-precheck.ts#L109)

该 ChangeSet 的目标实体在当前客户端解析得到吗
