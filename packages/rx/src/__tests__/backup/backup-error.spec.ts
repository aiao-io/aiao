/**
 * @fileoverview US-217 备份错误：稳定 code、结构化细节、原因链。
 */

import { describe, expect, it } from 'vitest';
import { AiaoRxError } from '../../AiaoRxError.js';
import { AiaoRxBackupError, isAiaoRxBackupError } from '../../backup/backup-error.js';

describe('AiaoRxBackupError', () => {
  it('是 AiaoRxError 子类，携带 code / details / cause', () => {
    const cause = new Error('root');
    const error = new AiaoRxBackupError('incompatible_archive', 'bad', {
      details: { field: 'x', expected: 1, actual: 2 },
      cause
    });
    expect(error).toBeInstanceOf(AiaoRxError);
    expect(error).toBeInstanceOf(AiaoRxBackupError);
    expect(error.name).toBe('AiaoRxBackupError');
    expect(error.code).toBe('incompatible_archive');
    expect(error.details).toEqual({ field: 'x', expected: 1, actual: 2 });
    expect(error.cause).toBe(cause);
  });

  it('未给细节与原因时细节为空对象、不设 cause', () => {
    const error = new AiaoRxBackupError('aborted', 'stop');
    expect(error.details).toEqual({});
    expect('cause' in error).toBe(false);
  });

  it('isAiaoRxBackupError 按类型与 code 判别', () => {
    const error = new AiaoRxBackupError('target_busy', 'busy');
    expect(isAiaoRxBackupError(error)).toBe(true);
    expect(isAiaoRxBackupError(error, 'target_busy')).toBe(true);
    expect(isAiaoRxBackupError(error, 'target_not_empty')).toBe(false);
    expect(isAiaoRxBackupError(new AiaoRxError('x'))).toBe(false);
    expect(isAiaoRxBackupError('target_busy')).toBe(false);
  });
});
