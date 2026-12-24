/**
 * @fileoverview 本地库与身份绑定的纯函数面（US-035）。
 *
 * @remarks
 * 这一层防的事故没有编译期形态：同一个本地库换了登录身份，上一个身份同步下来的行仍在库里，
 * 下一个身份离线打开就读得到。所以断言集中在三件事上：
 *
 * 1. **身份键与库名**：确定、互不相撞、不泄露用户 id 原文；键的值按常量钉死，不拿同一份代码算期望；
 * 2. **库内绑定的核对**：对不上就抛，且「带前缀但读不懂」不能被当成「没绑定」；
 * 3. **与远端交换数据前的核对**：每次都问当前调用者，不缓存，对不上就抛。
 */

import { firstValueFrom, lastValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AiaoRxError } from '../../AiaoRxError.js';
import {
  AiaoRxIdentityMismatchError,
  assertAiaoRxIdentity,
  assertCallerIdentity,
  assertIdentityBinding,
  createIdentityGuardedQueryCacheRemote,
  getAiaoRxIdentityDatabaseName,
  getAiaoRxIdentityKey,
  getAiaoRxIdentityKeys,
  getLegacyAiaoRxIdentityDatabaseName,
  identityWatermarkName,
  RX_ANONYMOUS_SUBJECT,
  RX_IDENTITY_CLAIM_NAME,
  RX_IDENTITY_WATERMARK_PREFIX,
  type AiaoRxIdentity
} from '../../system/identity-binding.js';

const SCOPE = 'https://project-a.supabase.co';
const USER_A = '00000000-0000-4000-8000-0000000000a1';
const USER_B = '00000000-0000-4000-8000-0000000000b2';

const identityOf = (subject: string, scope = SCOPE): AiaoRxIdentity => ({ scope, subject });
const remoteIdentity = (subject: string, scope = SCOPE): AiaoRxIdentity => identityOf(subject, scope);

/**
 * 后端 {@link SCOPE} 上三个身份的两种身份键，写死的真实值。
 *
 * @remarks
 * `legacy` 是 npm 上 0.0.29 的 `identityFingerprint()` 对同一身份的返回值，`current` 是 0.0.30 起落盘的值。
 * 两种都已经写在用户的库里，**对不上时改代码，不改常量**。
 */
const GOLDEN_KEYS = [
  [
    USER_A,
    {
      current: 'd2ca0db4dc4d48b9eb4f4cc47f89006803e3fc076cf44ae49ebd1b7201d8f9a2',
      legacy: '41385d3f0508c41725702dbfd21e08cd2447086ae7ccfec97fb458be78486db6'
    }
  ],
  [
    USER_B,
    {
      current: 'fb5beedf16b776be9dbae5e3e996d2d74bd4e667b300c5a8987f576f2dbbe610',
      legacy: 'c50024a6042d316ceeedaac0c2087f7f27bfeea50265cd408c93ed0363e73f30'
    }
  ],
  [
    RX_ANONYMOUS_SUBJECT,
    {
      current: '56bb131dee78b7e096bd7fc98e9d444e93078fc4e63fb0f47646e7c49c912405',
      legacy: '6791e2aaa131a05097df6b017573bb771f0a73dd06561ad28a3e4d376725b57d'
    }
  ]
] as const;

describe('身份键', () => {
  it('同一组输入得到同一个键，是 64 位小写十六进制', () => {
    const key = getAiaoRxIdentityKey(identityOf(USER_A));
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(getAiaoRxIdentityKey(identityOf(USER_A))).toBe(key);
  });

  it.each(GOLDEN_KEYS)('%s 的现行键与 0.0.29 的旧键都是写死的值', (subject, keys) => {
    expect(getAiaoRxIdentityKeys(identityOf(subject))).toEqual(keys);
    expect(getAiaoRxIdentityKey(identityOf(subject))).toBe(keys.current);
  });

  it('身份不同、后端不同，键都不同', () => {
    const keys = new Set([
      getAiaoRxIdentityKey(identityOf(RX_ANONYMOUS_SUBJECT)),
      getAiaoRxIdentityKey(identityOf(USER_A)),
      getAiaoRxIdentityKey(identityOf(USER_B)),
      getAiaoRxIdentityKey(identityOf(USER_A, 'https://project-b.supabase.co'))
    ]);
    expect(keys.size).toBe(4);
  });

  it('后端标识与身份的拼接没有歧义：("a","bc") 与 ("ab","c") 是两个键', () => {
    expect(getAiaoRxIdentityKey({ scope: 'a', subject: 'bc' })).not.toBe(
      getAiaoRxIdentityKey({ scope: 'ab', subject: 'c' })
    );
  });

  it('键里不含用户 id 与后端标识的原文', () => {
    const key = getAiaoRxIdentityKey(identityOf(USER_A));
    expect(key).not.toContain(USER_A);
    expect(key).not.toContain('supabase');
  });
});

describe('按身份算库名', () => {
  it('anon、A、B 三个名字互不相同；重复计算结果不变；不含用户 id 原文', () => {
    const names = [RX_ANONYMOUS_SUBJECT, USER_A, USER_B].map(subject =>
      getAiaoRxIdentityDatabaseName('todo', identityOf(subject))
    );
    expect(new Set(names).size).toBe(3);
    expect(getAiaoRxIdentityDatabaseName('todo', identityOf(USER_A))).toBe(names[1]);
    for (const name of names) {
      expect(name.startsWith('todo-')).toBe(true);
      expect(name).not.toContain(USER_A);
      expect(name).not.toContain(USER_B);
    }
  });

  it('同一个身份、两个不同的后端标识，名字不同', () => {
    expect(getAiaoRxIdentityDatabaseName('todo', identityOf(USER_A))).not.toBe(
      getAiaoRxIdentityDatabaseName('todo', identityOf(USER_A, 'https://project-b.supabase.co'))
    );
  });

  it('基础名为空时拒绝', () => {
    expect(() => getAiaoRxIdentityDatabaseName('', identityOf(USER_A))).toThrow(AiaoRxError);
  });

  it('给了本地后端的库名上限：连同 `@0_1` 后缀量字节数，正好到上限放行，超一个字节就在打开库之前报错并写明上限与实际长度（US-237）', () => {
    // 库名是 `<基础名>-<16 位十六进制>`，后端看到的是 `<库名>@0_1`：比基础名多 21 个字节
    const base = 'a'.repeat(28);
    expect(getAiaoRxIdentityDatabaseName(base, identityOf(USER_A), { maxBytes: 49 })).toBe(
      getAiaoRxIdentityDatabaseName(base, identityOf(USER_A))
    );
    const long = 'a'.repeat(29);
    expect(() => getAiaoRxIdentityDatabaseName(long, identityOf(USER_A), { maxBytes: 49 })).toThrow(AiaoRxError);
    expect(() => getAiaoRxIdentityDatabaseName(long, identityOf(USER_A), { maxBytes: 49 })).toThrow(
      /50 bytes.*at most 49 bytes.*at most 28 bytes/
    );
    // 按 UTF-8 字节数量，不按字符数：一个汉字三个字节
    expect(() => getAiaoRxIdentityDatabaseName('库'.repeat(10), identityOf(USER_A), { maxBytes: 49 })).toThrow(
      /51 bytes/
    );
  });
});

describe('按身份算 0.0.29 的旧库名', () => {
  it.each([
    [USER_A, 'todo-41385d3f0508c417', 'todo-d2ca0db4dc4d48b9'],
    [USER_B, 'todo-c50024a6042d316c', 'todo-fb5beedf16b776be'],
    [RX_ANONYMOUS_SUBJECT, 'todo-6791e2aaa131a050', 'todo-56bb131dee78b7e0']
  ])('%s：旧库名与现行库名都是写死的值', (subject, legacyName, currentName) => {
    expect(getLegacyAiaoRxIdentityDatabaseName('todo', identityOf(subject))).toBe(legacyName);
    expect(getAiaoRxIdentityDatabaseName('todo', identityOf(subject))).toBe(currentName);
  });

  it('基础名为空、身份不合法、超出后端上限：与现行库名一样拒绝', () => {
    expect(() => getLegacyAiaoRxIdentityDatabaseName('', identityOf(USER_A))).toThrow(AiaoRxError);
    expect(() => getLegacyAiaoRxIdentityDatabaseName('todo', identityOf(''))).toThrow(AiaoRxError);
    expect(() => getLegacyAiaoRxIdentityDatabaseName('a'.repeat(29), identityOf(USER_A), { maxBytes: 49 })).toThrow(
      /50 bytes.*at most 49 bytes.*at most 28 bytes/
    );
  });
});

describe('身份声明的形状', () => {
  it.each([
    ['缺后端标识', { scope: '', subject: USER_A }],
    ['缺身份', { scope: SCOPE, subject: '' }],
    ['后端标识不是字符串', { scope: 1, subject: USER_A }],
    ['身份不是字符串', { scope: SCOPE, subject: undefined }],
    ['不是对象', 'user-a']
  ])('%s：拒绝', (_label, identity) => {
    expect(() => assertAiaoRxIdentity(identity as unknown as AiaoRxIdentity)).toThrow(AiaoRxError);
  });

  it('合法声明放行', () => {
    expect(() => assertAiaoRxIdentity(identityOf(USER_A))).not.toThrow();
  });
});

describe('库内绑定的核对', () => {
  const keysA = getAiaoRxIdentityKeys(identityOf(USER_A));
  const keysB = getAiaoRxIdentityKeys(identityOf(USER_B));
  const keyA = keysA.current;
  const keyB = keysB.current;

  it('行名带前缀，能原样读回身份键', () => {
    expect(identityWatermarkName(keyA)).toBe(`${RX_IDENTITY_WATERMARK_PREFIX}${keyA}`);
  });

  it('没有声明身份：不核对，返回 false', () => {
    expect(assertIdentityBinding([identityWatermarkName(keyA)], undefined)).toBe(false);
  });

  it('库里没有绑定行：放行，返回 false（调用方据此决定要不要绑定）', () => {
    expect(assertIdentityBinding(['0001-init', '__rx_system_schema__:9'], keysA)).toBe(false);
  });

  it('库已绑定的就是本身份：放行，返回 true', () => {
    expect(assertIdentityBinding(['0001-init', identityWatermarkName(keyA)], keysA)).toBe(true);
  });

  it('库已绑定别的身份：抛身份不匹配，带上两边的键', () => {
    let thrown: unknown;
    try {
      assertIdentityBinding([identityWatermarkName(keyA)], keysB);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(thrown).toBeInstanceOf(AiaoRxError);
    expect(thrown).toMatchObject({ source: 'database', clientKey: keyB, foundKeys: [keyA] });
  });

  it('库里同时有本身份与别的身份的行：同样拒绝（不能因为「也有我的」就放行）', () => {
    expect(() => assertIdentityBinding([identityWatermarkName(keyA), identityWatermarkName(keyB)], keysB)).toThrow(
      AiaoRxIdentityMismatchError
    );
  });

  it('库绑定的是本身份 0.0.29 的旧键：认作本人，返回 false（调用方据此改写成现行键）', () => {
    expect(assertIdentityBinding([RX_IDENTITY_CLAIM_NAME, identityWatermarkName(keysA.legacy)], keysA)).toBe(false);
  });

  it('本身份的旧键与现行键同时在：认作本人，返回 false（调用方据此收敛成一行）', () => {
    expect(assertIdentityBinding([identityWatermarkName(keysA.legacy), identityWatermarkName(keyA)], keysA)).toBe(
      false
    );
  });

  it.each([
    ['只有别人的旧键', [keysB.legacy]],
    ['本身份的旧键与别人的旧键', [keysA.legacy, keysB.legacy]],
    ['本身份的旧键与别人的现行键', [keysA.legacy, keysB.current]],
    ['本身份的两种键与别人的旧键', [keysA.legacy, keysA.current, keysB.legacy]]
  ])('%s：拒绝，foundKeys 只列别人的键', (_label, bound) => {
    const thrown = (() => {
      try {
        return assertIdentityBinding(bound.map(identityWatermarkName), keysA);
      } catch (error) {
        return error;
      }
    })();
    expect(thrown).toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(thrown).toMatchObject({
      source: 'database',
      clientKey: keysA.current,
      foundKeys: bound.filter(key => key === keysB.legacy || key === keysB.current)
    });
  });

  it('报错文案不含用户 id 原文，并指向按身份算库名的工具', () => {
    const error = (() => {
      try {
        assertIdentityBinding([identityWatermarkName(keyA)], keysB);
      } catch (thrown) {
        return thrown as Error;
      }
      throw new Error('expected a throw');
    })();
    expect(error.message).not.toContain(USER_A);
    expect(error.message).not.toContain(USER_B);
    expect(error.message).toContain('getAiaoRxIdentityDatabaseName');
  });
});

describe('与远端交换数据前的核对', () => {
  it('没有声明身份：不问远端', async () => {
    const callerIdentity = vi.fn(async () => remoteIdentity(USER_B));
    await expect(assertCallerIdentity(undefined, { callerIdentity })).resolves.toBeUndefined();
    expect(callerIdentity).not.toHaveBeenCalled();
  });

  it('远端报告的就是声明的身份：放行', async () => {
    await expect(
      assertCallerIdentity(identityOf(USER_A), { callerIdentity: async () => remoteIdentity(USER_A) })
    ).resolves.toBeUndefined();
  });

  it('未登录声明为 anon，远端报告 anon：放行', async () => {
    await expect(
      assertCallerIdentity(identityOf(RX_ANONYMOUS_SUBJECT), {
        callerIdentity: async () => remoteIdentity(RX_ANONYMOUS_SUBJECT)
      })
    ).resolves.toBeUndefined();
  });

  it('远端会话实际是别的身份：抛身份不匹配，带上两边的键', async () => {
    const error = await assertCallerIdentity(identityOf(USER_A), {
      callerIdentity: async () => remoteIdentity(USER_B)
    }).catch((rejection: unknown) => rejection);
    expect(error).toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(error).toMatchObject({
      source: 'remote',
      clientKey: getAiaoRxIdentityKey(identityOf(USER_A)),
      foundKeys: [getAiaoRxIdentityKey(identityOf(USER_B))]
    });
    expect((error as Error).message).not.toContain(USER_A);
    expect((error as Error).message).not.toContain(USER_B);
  });

  it('登录用户的库遇到未登录的会话：同样拒绝', async () => {
    await expect(
      assertCallerIdentity(identityOf(USER_A), { callerIdentity: async () => remoteIdentity(RX_ANONYMOUS_SUBJECT) })
    ).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
  });

  // RV-01a21182277b752b859ed1effe55f063：核对是严格相等、不做归一化（库名与绑定都按原文取摘要），
  // 但只差格式时报错必须一眼看得出是 scope 写法不一致，而不是像换了登录身份
  it.each([
    ['尾斜杠', `${SCOPE}/`],
    ['带路径段', `${SCOPE}/rest/v1`],
    ['大写主机名', 'https://Project-A.supabase.co']
  ])('声明的 scope 与远端报告的只差格式（%s）：仍拒绝，报错写出两边的 scope 原文', async (_case, declared) => {
    const error = await assertCallerIdentity(identityOf(USER_A, declared), {
      callerIdentity: async () => remoteIdentity(USER_A)
    }).catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect(error).toMatchObject({ source: 'remote', scopes: { client: declared, remote: SCOPE } });
    expect((error as Error).message).toContain(`"${declared}"`);
    expect((error as Error).message).toContain(`"${SCOPE}"`);
    expect((error as Error).message).not.toContain(USER_A);
  });

  it('scope 相同、subject 不同：报错不带 scope 字段，文案仍不含用户 id 原文', async () => {
    const error = await assertCallerIdentity(identityOf(USER_A), {
      callerIdentity: async () => remoteIdentity(USER_B)
    }).catch((rejection: unknown) => rejection);

    expect(error).toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect((error as AiaoRxIdentityMismatchError).scopes).toBeUndefined();
    expect((error as Error).message).not.toContain(SCOPE);
  });

  it('每次都问，不缓存：同一个适配器前后两次答案不同，两次各自判定', async () => {
    const answers = [USER_A, USER_B];
    const remote = { callerIdentity: async () => remoteIdentity(answers.shift() as string) };
    await expect(assertCallerIdentity(identityOf(USER_A), remote)).resolves.toBeUndefined();
    await expect(assertCallerIdentity(identityOf(USER_A), remote)).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
  });

  it('远端适配器不报告调用者身份：拒绝，不当作通过', async () => {
    const error = await assertCallerIdentity(identityOf(USER_A), {}).catch((rejection: unknown) => rejection);
    expect(error).toBeInstanceOf(AiaoRxError);
    expect(error).not.toBeInstanceOf(AiaoRxIdentityMismatchError);
    expect((error as Error).message).toContain('callerIdentity');
  });

  it('远端报告了空身份：拒绝，不当作 anon', async () => {
    await expect(
      assertCallerIdentity(identityOf(USER_A), { callerIdentity: async () => ({ scope: '', subject: '' }) })
    ).rejects.toBeInstanceOf(AiaoRxError);
  });
});

describe('QueryCache 的远端守卫', () => {
  const createRemote = () => ({
    fetchMetadata: vi.fn(() => of([{ id: '1', updatedAt: '2026-11-20T00:00:00.000Z' }])),
    findByIds: vi.fn(() => of([{ id: '1' }])),
    create: vi.fn((_entity: string, data: unknown) => of(data)),
    update: vi.fn((_entity: string, _id: string, data: unknown) => of(data)),
    delete: vi.fn(() => of(undefined))
  });

  it('没有声明身份：原样返回同一个对象', () => {
    const remote = createRemote();
    expect(createIdentityGuardedQueryCacheRemote(undefined, remote as never)).toBe(remote);
  });

  it('身份对得上：五个入口都照常转发', async () => {
    const remote = createRemote();
    const guarded = createIdentityGuardedQueryCacheRemote(identityOf(USER_A), {
      ...remote,
      callerIdentity: async () => remoteIdentity(USER_A)
    } as never);

    await expect(firstValueFrom(guarded.fetchMetadata('Todo', { combinator: 'and', rules: [] }))).resolves.toHaveLength(
      1
    );
    await expect(firstValueFrom(guarded.findByIds('Todo', ['1']))).resolves.toEqual([{ id: '1' }]);
    await expect(firstValueFrom(guarded.create!('Todo', { id: '2' }))).resolves.toEqual({ id: '2' });
    await expect(firstValueFrom(guarded.update!('Todo', '2', { title: 'x' }))).resolves.toEqual({ title: 'x' });
    await expect(lastValueFrom(guarded.delete!('Todo', ['2']))).resolves.toBeUndefined();
    expect(remote.fetchMetadata).toHaveBeenCalledTimes(1);
    expect(remote.delete).toHaveBeenCalledWith('Todo', ['2']);
  });

  it('远端会话是别的身份：五个入口都先报身份不匹配，一个远端请求都不发', async () => {
    const remote = createRemote();
    const guarded = createIdentityGuardedQueryCacheRemote(identityOf(USER_A), {
      ...remote,
      callerIdentity: async () => remoteIdentity(USER_B)
    } as never);

    await expect(
      firstValueFrom(guarded.fetchMetadata('Todo', { combinator: 'and', rules: [] }))
    ).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
    await expect(firstValueFrom(guarded.findByIds('Todo', ['1']))).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
    await expect(firstValueFrom(guarded.create!('Todo', { id: '2' }))).rejects.toBeInstanceOf(
      AiaoRxIdentityMismatchError
    );
    await expect(firstValueFrom(guarded.update!('Todo', '2', {}))).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
    await expect(firstValueFrom(guarded.delete!('Todo', '2'))).rejects.toBeInstanceOf(AiaoRxIdentityMismatchError);
    for (const method of Object.values(remote)) expect(method).not.toHaveBeenCalled();
  });

  it('订阅之前不核对也不发请求；每次订阅各核对一次', async () => {
    const remote = createRemote();
    const callerIdentity = vi.fn(async () => remoteIdentity(USER_A));
    const guarded = createIdentityGuardedQueryCacheRemote(identityOf(USER_A), { ...remote, callerIdentity } as never);

    const request$ = guarded.findByIds('Todo', ['1']);
    expect(callerIdentity).not.toHaveBeenCalled();
    expect(remote.findByIds).not.toHaveBeenCalled();

    await firstValueFrom(request$);
    await firstValueFrom(request$);
    expect(callerIdentity).toHaveBeenCalledTimes(2);
    expect(remote.findByIds).toHaveBeenCalledTimes(2);
  });

  it('远端没有的可选写入口，守卫之后同样没有（引擎靠它判断能力）', () => {
    const { fetchMetadata, findByIds } = createRemote();
    const readOnly = { fetchMetadata, findByIds };
    const guarded = createIdentityGuardedQueryCacheRemote(identityOf(USER_A), {
      ...readOnly,
      callerIdentity: async () => remoteIdentity(USER_A)
    } as never);
    expect(guarded.create).toBeUndefined();
    expect(guarded.update).toBeUndefined();
    expect(guarded.delete).toBeUndefined();
  });

  it('远端自己的错误原样传出，不被守卫吞掉', async () => {
    const boom = new Error('offline');
    const remote = { ...createRemote(), findByIds: vi.fn(() => throwError(() => boom)) };
    const guarded = createIdentityGuardedQueryCacheRemote(identityOf(USER_A), {
      ...remote,
      callerIdentity: async () => remoteIdentity(USER_A)
    } as never);
    await expect(firstValueFrom(guarded.findByIds('Todo', ['1']))).rejects.toBe(boom);
  });
});
