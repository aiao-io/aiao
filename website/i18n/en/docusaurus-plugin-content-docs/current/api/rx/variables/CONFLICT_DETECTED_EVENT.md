# CONFLICT_DETECTED_EVENT

```ts
const CONFLICT_DETECTED_EVENT: 'CONFLICT_DETECTED';
```

Defined in: [rx/src/rx-events.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L133)

同步过程中检出冲突

## Remarks

只报「检出」，不代表同步就此停下——冲突的处置由冲突策略决定。
需要人工介入的那一部分另发 [CONFLICT\_PENDING\_EVENT](/api/rx/variables/CONFLICT_PENDING_EVENT.md)。
