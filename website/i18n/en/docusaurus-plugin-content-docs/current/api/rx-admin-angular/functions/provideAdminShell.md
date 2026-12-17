# provideAdminShell()

```ts
function provideAdminShell(shell): EnvironmentProviders;
```

Defined in: [rx-admin-angular/src/context.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-angular/src/context.ts#L34)

提供外壳，并在环境初始化时把外壳绑定到浏览器（快捷键、主题、布局变量、标题），注入器销毁时解除。
环境初始化早于任何组件的首次渲染，因此不会出现主题闪烁；`attach` 幂等。

## Parameters

| Parameter | Type                                                                            | Description                        |
| --------- | ------------------------------------------------------------------------------- | ---------------------------------- |
| `shell`   | [`AdminShell`](/api/rx-admin/interfaces/AdminShell.md)&lt;`LucideIconInput`&gt; | 由 `createAdminShell` 创建的外壳。 |

## Returns

`EnvironmentProviders`

环境提供器，放进 `bootstrapApplication` / 路由 / `TestBed` 的 `providers`。

## Example

```ts
const shell = createAdminShell<AdminIcon>({
  navigate: url => void router.navigateByUrl(url),
  brand: { title: '工作台' }
});
bootstrapApplication(App, { providers: [provideAdminShell(shell)] });
```
