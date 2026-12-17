# ListOptions

Defined in: [rx-plugin-storage/src/storage.helpers.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L59)

metadata 列表查询选项。

## Properties

### path? \{#path\}

```ts
path?: string;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L68)

要列出的目录，省略即整库。

#### Remarks

`''` 与 `'/'` 等价，都表示根目录 —— 二者都会被 [normalizeDirectoryPath](/api/rx-plugin-storage/functions/normalizeDirectoryPath.md) 规范化为 `'/'`。
想要「根目录及其全部子目录」请显式传 [ListOptions.recursive](#recursive)，
不要靠省略 `path` 来表达（STOR-005）。

---

### recursive? \{#recursive\}

```ts
recursive?: boolean;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L76)

是否连同子目录一起返回。

#### Default Value

false（只返回 `path` 下的直属文件）

#### Remarks

省略 `path` 时本选项无意义：不限定目录本就返回整库全部 metadata。
