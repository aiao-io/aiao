/**
 * @fileoverview 应用自己的触发器、视图里有没有提到一个名字（US-045）。
 */
import { describe, expect, it } from 'vitest';
import { appObjectsReason, mentionsIdentifier } from '../../system/app-objects.js';

describe('mentionsIdentifier', () => {
  it.each([
    ['不带引号', 'NEW.legacy := 1'],
    ['带引号', 'SET "legacy" = 1'],
    ['大小写不同', 'SELECT LEGACY'],
    ['在文本里', `EXECUTE format('%I', 'legacy')`],
    ['在注释里', '-- legacy'],
    ['在开头', 'legacy']
  ])('提到了，%s', (_how, text) => {
    expect(mentionsIdentifier(text, 'legacy')).toBe(true);
  });

  it.each([
    ['后面还有', 'legacy_id'],
    ['前面还有', 'old_legacy'],
    ['后面接着 $', 'legacy$x'],
    ['后面接着汉字', 'legacy列'],
    ['没有', 'title']
  ])('是别的名字，%s：不算', (_how, text) => {
    expect(mentionsIdentifier(`SELECT ${text} FROM a`, 'legacy')).toBe(false);
  });

  it.each([
    ['表名里的 $', 'app$note', 'ON "APP$NOTE" BEGIN'],
    ['正则里的字', 'a.b(c)', 'NEW."a.b(c)"'],
    ['双引号写成两个', 'a"b', 'NEW."a""b"'],
    ['反引号写成两个', 'a`b', 'NEW.`a``b`'],
    ['汉字', '标题', 'NEW.标题']
  ])('名字里有%s', (_what, name, text) => {
    expect(mentionsIdentifier(text, name)).toBe(true);
    expect(mentionsIdentifier(text, `${name}x`)).toBe(false);
  });

  it('名字可能截短过：语句里写着全名的也算', () => {
    expect(mentionsIdentifier('NEW."preferred_supplier"', 'preferred_sup')).toBe(false);
    expect(mentionsIdentifier('NEW."preferred_supplier"', 'preferred_sup', true)).toBe(true);
  });
});

it('原因里写着是哪几个', () => {
  expect(appObjectsReason(['trigger audit on app$note', 'view titles'])).toBe(
    `blocked by the app's own trigger audit on app$note, view titles`
  );
});
