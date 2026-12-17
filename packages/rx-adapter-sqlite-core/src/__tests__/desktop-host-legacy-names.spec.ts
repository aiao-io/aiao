import { describe, expect, it } from 'vitest';
import { DESKTOP_HOST_TEMPORARY_SUFFIX, isDesktopHostTemporaryName } from '../desktop/desktop-host-protocol.js';

/**
 * 改名前（0.0.29 及更早）的宿主写下的临时产物后缀。夹具刻意保留旧名：它是上一代宿主崩溃留下的
 * 真实形态，升级后的清扫必须认得它。取值与 Rust 侧 `file/mod.rs` 的
 * `recognizes_the_legacy_temporary_suffix_with_the_same_shape` 逐例对齐。
 */
const LEGACY_SUFFIX = '.rxdb-tmp';
const writeId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('isDesktopHostTemporaryName 认改名前的临时产物', () => {
  it('上一代宿主崩溃留下的 `.{writeId}` + 旧后缀同样是临时产物', () => {
    expect(isDesktopHostTemporaryName(`.${writeId}${LEGACY_SUFFIX}`)).toBe(true);
  });

  // 旧后缀走与现后缀同一套形状判据：多认一个后缀，不因为它是旧的就放宽
  it.each([
    ['用户自己叫旧后缀的文件', `report${LEGACY_SUFFIX}`],
    ['UUID 但没有前导点', `${writeId}${LEGACY_SUFFIX}`],
    ['后缀之后还有东西', `.${writeId}${LEGACY_SUFFIX}.bak`],
    ['大写 UUID', `.${writeId.toUpperCase()}${LEGACY_SUFFIX}`],
    ['只有旧后缀', LEGACY_SUFFIX],
    ['两种后缀叠在一起', `.${writeId}${LEGACY_SUFFIX}${DESKTOP_HOST_TEMPORARY_SUFFIX}`]
  ])('不认 %s', (_label, name) => {
    expect(isDesktopHostTemporaryName(name)).toBe(false);
  });

  it('新写入只用现后缀：导出的常量不是旧后缀', () => {
    expect(DESKTOP_HOST_TEMPORARY_SUFFIX).not.toBe(LEGACY_SUFFIX);
    expect(isDesktopHostTemporaryName(`.${writeId}${DESKTOP_HOST_TEMPORARY_SUFFIX}`)).toBe(true);
  });
});
