/**
 * 判断一份 package.json 里使用方会装的依赖是不是都来自 registry。
 *
 * 由 `registry-dependencies.mjs`、包组合门禁与 `release-pack.mjs` 共用，背景见 `registry-dependencies.mjs`。
 */

import semver from 'semver';

const FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'];

/** 去掉 `workspace:` 与 `npm:别名@` 之后的版本范围；不是这两种写法的原样返回。 */
const rangeOf = spec => spec.replace(/^workspace:/, '').replace(/^npm:(?:@[^/]+\/)?[^@/]+@/, '');

/** `workspace:^`、`workspace:~` 打包时换成带实际版本的范围，单看这个符号不是合法范围。 */
const fromRegistry = spec => /^workspace:[\^~]$/.test(spec) || semver.validRange(rangeOf(spec)) !== null;

/**
 * 找出不能从 registry 装的依赖。
 *
 * @param {Record<string, unknown>} manifest 工作区里的或 tgz 里的 package.json
 * @returns {string[]} 形如 `dependencies.wa-sqlite: https://…`，空数组即通过
 */
export const nonRegistryDependencies = manifest =>
  FIELDS.flatMap(field =>
    Object.entries(manifest[field] ?? {})
      .filter(([, spec]) => !fromRegistry(spec))
      .map(([name, spec]) => `${field}.${name}: ${spec}`)
  );
