import { useCallback, useEffect, useReducer, useRef } from 'react';

/**
 * 仅框架内部使用：把一件事推迟到下一次渲染提交之后做（Vue `nextTick`、Angular `afterNextRender` 的等价物）。
 * @returns 登记函数，身份稳定
 * @remarks 每件事只做一次：StrictMode 回放与 `<Activity>` 重显重跑 effect 时，已做过的不再做，焦点不会被重新拿走。
 */
export function useAfterRender(): (task: () => void) => void {
  const tasks = useRef<Array<() => void>>([]);
  const [revision, requestRender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    for (const task of tasks.current.splice(0)) task();
  }, [revision]);
  return useCallback(task => {
    tasks.current.push(task);
    requestRender();
  }, []);
}
