# LockScreen()

```ts
function LockScreen(): ReactElement;
```

Defined in: [rx-admin-react/src/lock/lock-screen.tsx:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-react/src/lock/lock-screen.tsx#L109)

锁屏：ui-sdk 模态对话框遮住界面（页面其余部分惰化、焦点陷在对话框里），不可关闭：Esc 与点击背景都无效，只有解锁才收起；
未设置密码时先要求设置，忘记密码可重置（数据不受影响）。

## Returns

`ReactElement`

锁屏元素；未锁定时不渲染内容。
