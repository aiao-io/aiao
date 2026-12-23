// 在 Deno（Supabase Edge Runtime）与 Workers（workerd）里运行 vitest 用例的最小替身（`run-specs.mjs` 打包时把 `vitest` 指到这里）：
// describe / it / it.each 只登记用例到 globalThis.__aiaoRuntimeTests，由各运行时的驱动依次执行；
// expect 的匹配器只实现跨运行时用例用到的那些，相等与子集比较交给 node:assert 的 deepStrictEqual（与 vitest 一样忽略值为 undefined 的属性）。
// 用例本身原样不改，替身只换掉测试框架；用例里不得使用替身没有的 API（缺了在打包后的运行时里直接报错，不会静默跳过）。
import assert from 'node:assert';

const registry = (globalThis.__aiaoRuntimeTests ??= []);
const prefixes = [];

export function describe(name, body) {
  prefixes.push(name);
  try {
    body();
  } finally {
    prefixes.pop();
  }
}
export function it(name, fn) {
  registry.push({ name: [...prefixes, name].join(' › '), fn });
}
const format = (template, values) => {
  let index = 0;
  return template.replace(/%[sdj]/g, () => String(values[index++]));
};
it.each = cases => (name, fn) => {
  for (const values of cases) {
    const list = Array.isArray(values) ? values : [values];
    it(format(name, list), () => fn(...list));
  }
};
export const test = it;

/** 去掉值为 undefined 的属性后再比较（vitest 的 toEqual 也这样）。 */
function defined(value) {
  if (Array.isArray(value)) return value.map(defined);
  if (!value || typeof value !== 'object' || value.constructor !== Object) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, defined(item)])
  );
}
/** 子集比较：期望里出现的键必须相等（对象逐层，其余按 deepStrictEqual）。 */
function matches(actual, expected) {
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) {
    assert.deepStrictEqual(defined(actual), defined(expected));
    return;
  }
  assert.ok(actual && typeof actual === 'object', `expected an object, received ${String(actual)}`);
  for (const [key, item] of Object.entries(expected)) matches(actual[key], item);
}
function matchers(actual, negate) {
  const check = (pass, message) => assert.ok(negate ? !pass : pass, negate ? `not: ${message}` : message);
  return {
    toBe: expected => check(Object.is(actual, expected), `expected ${String(actual)} to be ${String(expected)}`),
    toEqual: expected => {
      if (negate) assert.notDeepStrictEqual(defined(actual), defined(expected));
      else assert.deepStrictEqual(defined(actual), defined(expected));
    },
    toMatchObject: expected => matches(actual, expected),
    toContain: expected =>
      check(actual.includes(expected), `expected ${String(actual)} to contain ${String(expected)}`),
    toHaveLength: length => check(actual.length === length, `expected length ${length}, received ${actual.length}`),
    toBeNull: () => check(actual === null, `expected ${String(actual)} to be null`),
    toBeUndefined: () => check(actual === undefined, `expected ${String(actual)} to be undefined`),
    toBeLessThanOrEqual: limit => check(actual <= limit, `expected ${String(actual)} <= ${String(limit)}`),
    toBeInstanceOf: type => check(actual instanceof type, `expected an instance of ${type.name}`),
    toThrow: expected => {
      if (negate) assert.doesNotThrow(actual);
      else if (expected) assert.throws(actual, expected);
      else assert.throws(actual);
    }
  };
}
export function expect(actual) {
  return {
    ...matchers(actual, false),
    not: matchers(actual, true),
    resolves: {
      toEqual: async expected => assert.deepStrictEqual(defined(await actual), defined(expected)),
      toMatchObject: async expected => matches(await actual, expected),
      toBe: async expected => assert.strictEqual(await actual, expected),
      toBeUndefined: async () => assert.strictEqual(await actual, undefined)
    },
    rejects: {
      toThrow: async expected => {
        if (expected) await assert.rejects(actual, expected);
        else await assert.rejects(actual);
      }
    }
  };
}
