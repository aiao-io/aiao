# DevToolsOpfsEntry

```ts
type DevToolsOpfsEntry =
  | {
      entries: readonly DevToolsOpfsEntry[];
      kind: 'directory';
      name: string;
      path: string;
    }
  | {
      kind: 'file';
      lastModified: number;
      name: string;
      path: string;
      size: number;
    };
```

Defined in: [rx-devtools/src/browser/opfs-files-provider.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/browser/opfs-files-provider.ts#L36)

一条目录项；`entries` 只在目录上出现。
