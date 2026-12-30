# admin-shell-cases

`@aiao/rx-admin` 三端绑定（`rx-admin-angular`、`rx-admin-react`、`rx-admin-vue`）共用的真实浏览器用例。内部模块，不发布。

三个包的单测跑在 happy-dom 里，那里没有排版、没有真实鼠标、也不会自动滚动。这里只放必须用真实浏览器才看得出的行为：
顶栏部件与页签的拖动、侧栏拖宽、偏好面板的停靠与焦点、命令面板的键盘、首屏主题、对比度等无障碍检查。

## 怎么跑

```bash
pnpm exec playwright install --only-shell chromium   # 第一次
pnpm nx run-many -t test-browser -p rx-admin-angular,rx-admin-react,rx-admin-vue --parallel=1
```

只跑一条：

```bash
pnpm nx test-browser rx-admin-vue --excludeTaskDependencies -- -t "自动滚动"
```

CI 的 `test (browser)` 任务按 `test-browser` 目标选项目，不用另外登记。
只改这里时，重跑的是三端的 `test-browser` 与类型检查；三个包不重新构建，管理台全栈 E2E 也不启动（`scripts/ci/affected-inputs.spec.mjs` 有用例核对）。

## 三端怎么保证是同一组用例

- 标题只有一份，在 `src/titles.ts`；用例本体在 `src/cases/`，少写一条实现过不了类型检查。
- 每一端的 `src/__tests__/browser/shell.browser.spec.*` 只写怎么挂载，再调用 `describeAdminShell`。
- `scripts/audit/admin-shell-cases.spec.mjs` 核对三端登记的标题都等于这份清单，并且都有 `test-browser` 目标。在某一端单独加用例会变红。
- 跳过的用例在 Vitest 里不算失败，所以同一个脚本也核对：`src/` 与三端的挂载文件里不能出现 `skip`、`skipIf`、`runIf`、`todo`、`only`、`fails`。

## 加一条用例

1. 在 `src/titles.ts` 加标题。
2. 在 `src/cases/` 对应的文件里写实现。用 `data-testid` 定位，不写某个框架才有的东西。
3. 三端各跑一遍。

要按住鼠标不放，用 `src/pointer.ts` 的 `hold`：里面的断言失败时它也会松手，不影响下一条用例。

`vitest-config.mjs` 与 `.d.mts` 成对放置：各包的 `vitest.browser.config.mts` 用相对路径加载它，写成 `.ts` 时 Vite 会对每次运行报警告。
