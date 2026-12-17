# REPOSITORY_SYNC_BEGIN_EVENT

```ts
const REPOSITORY_SYNC_BEGIN_EVENT: 'REPOSITORY_SYNC_BEGIN';
```

Defined in: [rx/src/rx-events.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L175)

单个仓库的同步开始

## Remarks

与 [SYNC\_BEGIN\_EVENT](/api/rx/variables/SYNC_BEGIN_EVENT.md) 是两个粒度：这一族按仓库逐个发，
用来驱动「哪张表正在同步」这类逐表进度显示。
