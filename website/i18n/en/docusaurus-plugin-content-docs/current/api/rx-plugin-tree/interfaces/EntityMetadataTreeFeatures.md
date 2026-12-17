# EntityMetadataTreeFeatures

Defined in: [rx-plugin-tree/src/entity/tree-metadata.interface.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/entity/tree-metadata.interface.ts#L12)

实体元数据树形结构特性接口

## Properties

### hasChildren? \{#haschildren\}

```ts
hasChildren?: boolean;
```

Defined in: [rx-plugin-tree/src/entity/tree-metadata.interface.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/entity/tree-metadata.interface.ts#L34)

是否有子节点
在树结构里使用，表示当前节点是否有子节点

#### Default

```ts
false;
```

---

### type? \{#type\}

```ts
type?: "adjacency-list";
```

Defined in: [rx-plugin-tree/src/entity/tree-metadata.interface.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/entity/tree-metadata.interface.ts#L27)

树形结构类型

目前仅支持 adjacency-list (邻接表模型)，未来可能支持其他模型：

- 'closure-table': 闭包表模型
- 'nested-set': 嵌套集模型
- 'materialized-path': 物化路径模型

参考资料：

- https://www.slideshare.net/slideshow/models-for-hierarchical-data/4179181
- https://schinckel.net/2014/09/13/long-live-adjacency-lists/

#### Default

```ts
'adjacency-list';
```
