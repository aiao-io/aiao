import { AiaoRxUniqueViolationError } from '@aiao/rx';
import { afterEach, describe, expect, it } from 'vitest';
import { CollaborationError } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { readableError } from './error-text.js';
import { useLabels } from './labels.js';

const repeated = (fields: readonly string[]) =>
  new AiaoRxUniqueViolationError('assets', 'Asset', fields[0]!, new Error('duplicate key value'), fields);

describe('错误的可读说法（ADMIN-US-232）', () => {
  afterEach(() => useLabels(undefined));

  it('写入撞上唯一约束：写明是哪种记录的哪几个字段重复、修改还在与下一步，不说可以再试一次；原文进技术详情', () => {
    useLabels({ entity: () => '资产', field: (_entity, _field, declared) => declared });
    const { code, message, raw } = readableError(repeated(['categoryId', 'status']), assetSchema);
    expect(code).toBe('duplicate');
    expect(message).toBe(
      '有两条「资产」的「分类、状态」重复，没有写进此设备，再试一次也没有用：先把其中一条改成别的取值（已经在主干里的，改好之后要合并到主干），再回来继续。此设备上的修改都还在'
    );
    expect(raw).toBe('AiaoRxUniqueViolationError: duplicate key value');
  });

  it('还没有读到数据模式清单时同样写明，字段用宿主的标签，宿主也没有时用字段名', () => {
    expect(readableError(repeated(['name'])).message).toContain('有两条「Asset」的「name」重复');
    useLabels({ entity: () => '资产', field: () => '名称' });
    expect(readableError(repeated(['name'])).message).toContain('有两条「资产」的「名称」重复');
  });

  it('协作错误原样；网络异常与未预期的错误换成可读说法，原文进技术详情', () => {
    expect(readableError(new CollaborationError('limit', '太多'))).toEqual({
      code: 'limit',
      message: '太多',
      raw: null
    });
    expect(readableError(new TypeError('Failed to fetch'))).toMatchObject({
      code: 'network',
      raw: 'TypeError: Failed to fetch'
    });
    expect(readableError(new Error('boom'))).toEqual({
      code: 'unknown',
      message: '操作没有完成：发生了未预期的错误，可以再试一次',
      raw: 'Error: boom'
    });
  });
});
