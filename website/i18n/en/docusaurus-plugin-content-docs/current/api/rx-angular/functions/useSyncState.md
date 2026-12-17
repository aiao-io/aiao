# useSyncState()

```ts
function useSyncState(): SyncStateResource;
```

Defined in: [rx-angular/src/use-sync-state.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-sync-state.ts#L71)

读取当前数据库的同步状态。

## Returns

[`SyncStateResource`](/api/rx-angular/interfaces/SyncStateResource.md)

见 [SyncStateResource](/api/rx-angular/interfaces/SyncStateResource.md)

## Throws

没有 `provideAiaoRx`、数据库尚未就绪，或创建失败时抛错（与 `useAiaoRx` 同语义）

## Example

```typescript
@Component({
  template: `
    @if (!sync.online()) {
      <span>离线 · 待推 {{ sync.pendingCount() }} 条</span>
    }
  `
})
export class SyncBanner {
  readonly sync = useSyncState();
}
```

## Remarks

**必须在 Angular 注入上下文中调用** —— 它经 `useAiaoRx()` 取库，订阅也挂在当前
`DestroyRef` 上，注入器销毁时自动退订。

数据库取不到时**抛错而不是**返回一份「一切正常」的默认值：那会把「面板没接上」
伪装成「没有待推变更」，恰好是最需要出声的时候不出声。

上游是 `BehaviorSubject` 支撑的流，首次读取即拿到当前值，因此 `initialValue`
实际上观察不到 —— 它仍取自同一份快照，不引入第二个初值口径。
