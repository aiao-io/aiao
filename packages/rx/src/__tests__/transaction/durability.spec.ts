import { describe, expect, it, vi } from 'vitest';
import { DURABILITY_LOST_ERROR_CODE, isDurabilityLostError, settleCommitted } from '../../transaction/durability.js';

const lost = (): Error => Object.assign(new Error('not durable'), { code: DURABILITY_LOST_ERROR_CODE });

describe('isDurabilityLostError', () => {
  it('只按错误码认：适配器的错误类不在核心里', () => {
    expect(isDurabilityLostError(lost())).toBe(true);
    expect(isDurabilityLostError(Object.assign(new Error('x'), { code: 'STORAGE_NOT_WRITABLE' }))).toBe(false);
    expect(isDurabilityLostError(new Error('DURABILITY_LOST'))).toBe(false);
    expect(isDurabilityLostError({ code: DURABILITY_LOST_ERROR_CODE })).toBe(false);
    expect(isDurabilityLostError(undefined)).toBe(false);
  });

  // 外层包过一次的错误说的是别的事：接管切换把切换之前那几笔的没落盘换成「没有切换」，原始错误挂在 cause 上
  it('不顺着 cause 找', () => {
    expect(isDurabilityLostError(new Error('wrapped', { cause: lost() }))).toBe(false);
  });
});

describe('settleCommitted', () => {
  it('提交了：等收尾做完，交回事务的结果', async () => {
    const steps: string[] = [];

    const result = await settleCommitted(Promise.resolve(7), async () => {
      await Promise.resolve();
      steps.push('settled');
    });

    expect({ result, steps }).toEqual({ result: 7, steps: ['settled'] });
  });

  it('提交了但没落盘：先收尾，再原样抛出', async () => {
    const error = lost();
    const settle = vi.fn();

    await expect(settleCommitted(Promise.reject(error), settle)).rejects.toBe(error);

    expect(settle).toHaveBeenCalledOnce();
  });

  // 调用方靠错误码决定要不要重做：被收尾的错误盖掉，它就会把已经提交的操作再做一遍
  it('提交了但没落盘，收尾也抛错：仍抛没落盘的错误，收尾的错误打到控制台', async () => {
    const error = lost();
    const settleError = new Error('listener failed');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const settling = settleCommitted(Promise.reject(error), () => {
      throw settleError;
    });

    await expect(settling).rejects.toBe(error);
    expect(errorSpy).toHaveBeenCalledWith(expect.any(String), settleError);
    errorSpy.mockRestore();
  });

  it('提交了，收尾抛错：抛收尾的错误', async () => {
    const settleError = new Error('listener failed');

    const settling = settleCommitted(Promise.resolve(7), () => Promise.reject(settleError));

    await expect(settling).rejects.toBe(settleError);
  });

  it('回滚了：不收尾', async () => {
    const error = new Error('rolled back');
    const settle = vi.fn();

    await expect(settleCommitted(Promise.reject(error), settle)).rejects.toBe(error);

    expect(settle).not.toHaveBeenCalled();
  });
});
