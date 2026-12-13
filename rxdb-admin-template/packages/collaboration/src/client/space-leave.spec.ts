import { describe, expect, it, vi } from 'vitest';
import { canLeaveSpace, registerSpaceLeaveGuard } from './space-leave.js';

describe('离开空间的拦截（ADMIN-US-237 AC#8）', () => {
  it('没有登记时放行；登记后按判定函数，判定函数只收到路径；撤销后放行，旧的撤销不影响新登记的', () => {
    expect(canLeaveSpace('/dashboard')).toBe(true);
    const guard = vi.fn(() => false);
    const undo = registerSpaceLeaveGuard(guard);
    expect(canLeaveSpace('/s/a~b/history?x=1#y')).toBe(false);
    expect(guard).toHaveBeenCalledWith('/s/a~b/history');
    const next = registerSpaceLeaveGuard(() => true);
    undo();
    expect(canLeaveSpace('/dashboard')).toBe(true);
    next();
    expect(canLeaveSpace('/dashboard')).toBe(true);
  });
});
