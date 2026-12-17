/**
 * 回放器的内联样式。
 *
 * @remarks
 * 颜色都走 `--rx-replayer-*` 变量，宿主在任一祖先上覆盖即可换肤；默认值在浅色 / 深色下都满足 WCAG AA 对比度。
 * `.replayer-wrapper` / `.replayer-mouse` 是 rrweb `Replayer` 自己生成的节点，这里只给最少的定位样式，不依赖 rrweb 的样式表。
 */
export const REPLAYER_STYLE = `
.rx-replayer {
  --rx-replayer-fg: var(--rx-replayer-fg-override, #1f2328);
  --rx-replayer-bg: var(--rx-replayer-bg-override, #ffffff);
  --rx-replayer-muted: var(--rx-replayer-muted-override, #59636e);
  --rx-replayer-accent: var(--rx-replayer-accent-override, #0550ae);
  --rx-replayer-border: var(--rx-replayer-border-override, #d1d9e0);
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--rx-replayer-fg);
  background: var(--rx-replayer-bg);
  font: 14px/1.4 system-ui, sans-serif;
}
@media (prefers-color-scheme: dark) {
  .rx-replayer {
    --rx-replayer-fg: var(--rx-replayer-fg-override, #f0f6fc);
    --rx-replayer-bg: var(--rx-replayer-bg-override, #0d1117);
    --rx-replayer-muted: var(--rx-replayer-muted-override, #9198a1);
    --rx-replayer-accent: var(--rx-replayer-accent-override, #4493f8);
    --rx-replayer-border: var(--rx-replayer-border-override, #3d444d);
  }
}
.rx-replayer__stage {
  position: relative;
  overflow: auto;
  border: 1px solid var(--rx-replayer-border);
}
.rx-replayer__stage .replayer-wrapper {
  position: relative;
}
.rx-replayer__stage .replayer-wrapper > iframe {
  border: 0;
  pointer-events: none;
}
.rx-replayer__stage .replayer-mouse {
  position: absolute;
  width: 12px;
  height: 12px;
  margin: -6px 0 0 -6px;
  border-radius: 50%;
  background: var(--rx-replayer-accent);
  pointer-events: none;
}
.rx-replayer__controls {
  display: flex;
  align-items: center;
  gap: 8px;
}
.rx-replayer__timeline {
  flex: 1;
  accent-color: var(--rx-replayer-accent);
}
.rx-replayer button {
  color: inherit;
  background: transparent;
  border: 1px solid var(--rx-replayer-border);
  border-radius: 4px;
  padding: 2px 8px;
  font: inherit;
  cursor: pointer;
}
.rx-replayer button:focus-visible,
.rx-replayer__timeline:focus-visible {
  outline: 2px solid var(--rx-replayer-accent);
  outline-offset: 2px;
}
.rx-replayer__commits {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rx-replayer__status,
.rx-replayer__empty {
  margin: 0;
  color: var(--rx-replayer-muted);
}
.rx-replayer__error {
  color: var(--rx-replayer-fg);
}
`;
