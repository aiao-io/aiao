/**
 * 公开类型可具名消费（RRE-011）。
 *
 * @remarks
 * 只从包入口导入，避免测试通过内部路径绕过真实 consumer 契约。
 */
import { type AiaoRx } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import {
  AiaoRxProvider,
  makeAiaoRxProvider,
  useAiaoRx,
  useAiaoRxOptional,
  type AiaoRxProviderSet,
  type AiaoRxProviderType,
  type AiaoRxResource,
  type AiaoRxSource,
  type ProviderProps,
  type UseAiaoRx,
  type UseAiaoRxOptional,
  type UseOptions
} from '../index.js';

interface QueryOptions {
  readonly limit: number;
}

describe('公开类型可具名消费（RRE-011）', () => {
  it('UseOptions 可标注常量、factory 与调用方包装函数', () => {
    const constant: UseOptions<QueryOptions> = { limit: 10 };
    const factory: UseOptions<QueryOptions> = () => ({ limit: 20 });
    const wrap = <T>(options: UseOptions<T>): UseOptions<T> => options;

    expect([constant, factory, wrap({ limit: 30 })]).toHaveLength(3);
  });

  it('Provider 的公开类型可标注默认导出与自定义 provider 对', () => {
    const provider: AiaoRxProviderType<AiaoRx> = AiaoRxProvider;
    const reader: UseAiaoRx<AiaoRx> = useAiaoRx;
    const optionalReader: UseAiaoRxOptional<AiaoRx> = useAiaoRxOptional;
    const factory: <T extends AiaoRx>() => AiaoRxProviderSet<T> = makeAiaoRxProvider;
    // `db` 是 AiaoRxSource<T> 而非 T：实例、Promise、工厂三种形态都收（三端同一契约）。
    const acceptProps = <T extends AiaoRx>(props: ProviderProps<T>): AiaoRxSource<T> => props.db;

    expect([provider, reader, optionalReader, factory, acceptProps].every(value => typeof value === 'function')).toBe(
      true
    );
  });

  it('AiaoRxResource 可作为调用方封装的具名返回类型', () => {
    const read = (resource: AiaoRxResource<string[]>): readonly [string[], boolean, boolean | undefined] => [
      resource.value,
      resource.hasValue,
      resource.isEmpty
    ];

    expect(read).toBeTypeOf('function');
  });
});
