# NoCaptureReason

```ts
type NoCaptureReason =
  'untracked_target' | 'no_net_change' | 'domain_managed' | 'system_target' | 'capability_disabled';
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L112)

放行但不产生单元的理由；每一条对应矩阵里一组不同的行。
