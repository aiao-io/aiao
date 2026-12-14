import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { DESKTOP_APP_MANIFESTS } from '../apps/app-manifests';
import { APP_STORE_EN, APP_STORE_ZH } from '../apps/app-store/app-store-i18n';
import { BOOKS_EN, BOOKS_ZH } from '../apps/books/books-i18n';
import { LOCAL_CHAT_EN, LOCAL_CHAT_ZH } from '../apps/local-chat/local-chat-catalog';
import { MAPS_EN, MAPS_ZH } from '../apps/maps/maps-i18n';
import { PREVIEW_EN, PREVIEW_ZH } from '../apps/preview/preview-i18n';
import { SAFARI_EN, SAFARI_ZH } from '../apps/safari/safari-i18n';
import { TEXTEDIT_EN, TEXTEDIT_ZH } from '../apps/textedit/textedit-i18n';
import { ABOUT_EN, ABOUT_ZH } from './about-catalog';
import { CALCULATOR_EN, CALCULATOR_ZH } from './calculator-catalog';
import { CODING_EN, CODING_ZH } from './coding-catalog';
import { DISK_UTILITY_EN, DISK_UTILITY_ZH } from './disk-utility-catalog';
import { EXTERNAL_CONTENT_EN, EXTERNAL_CONTENT_ZH } from './external-content-catalog';
import { HELP_EN, HELP_ZH } from './help-catalog';
import { DESKTOP_MESSAGES_EN } from './messages-en';
import { DESKTOP_MESSAGES_ZH } from './messages-zh';
import { PHOTOS_EN, PHOTOS_ZH } from './photos-catalog';
import { PODCASTS_EN, PODCASTS_ZH } from './podcasts-catalog';
import { REMOTE_FILES_EN, REMOTE_FILES_ZH } from './remote-files-catalog';
import { REMOTE_TERMINAL_EN, REMOTE_TERMINAL_ZH } from './remote-terminal-catalog';
import { SETTINGS_EN, SETTINGS_ZH } from './settings-catalog';
import { SHELF_EN, SHELF_ZH } from './shelf-catalog';
import { TARGETS_EN, TARGETS_ZH } from './targets-catalog';
import { VOICE_EN, VOICE_ZH } from './voice-catalog';

/**
 * ADESK-US-132 阶段 2 门禁：源码里每个经 t() 使用的目录 key 都必须同时存在于中英目录。
 * 静态扫描 src/app（排除 spec 与目录文件自身）；t(key) 全链未命中的运行时行为是原样返回
 * key 本身，界面会直接露出英文键名，所以这道门禁把「漏登记」挡在提交前。
 */
const SRC_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** 逐个读出 src/app 下参与扫描的源文件（排除 spec 与目录文件自身）。 */
const sourceFiles = (): string[] => {
  const contents: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'i18n') walk(path);
        continue;
      }
      if (!entry.isFile() || !/\.(ts|html)$/.test(entry.name) || entry.name.endsWith('.spec.ts')) continue;
      contents.push(readFileSync(path, 'utf8'));
    }
  };
  walk(SRC_ROOT);
  return contents;
};

const usedKeys = (): Set<string> => {
  const keys = new Set<string>();
  for (const content of sourceFiles()) {
    // 只匹配完整的字面量参数，避免把拼接表达式的前缀视为目录键。
    const re = /(?:^|[^A-Za-z0-9_])t\('((?:[^'\\]|\\.)*)'(?=\s*[,)])/g;
    for (const match of content.matchAll(re)) {
      const key = match[1];
      if (!key || key.length > 90 || /[\\\n\r]/.test(key)) continue;
      keys.add(key);
    }
    // resolve 是搜索用的裸回调，排除 Promise 等对象的同名方法。
    for (const match of content.matchAll(/(?:^|[^.A-Za-z0-9_])resolve\('((?:[^'\\]|\\.)*)'/g)) {
      const key = match[1];
      if (!key || key.length > 90 || /[\\\n\r]/.test(key)) continue;
      keys.add(key);
    }
  }
  return keys;
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 运行时拼出来的 key（模板串 t(`a.${x}.b`) 与拼接 t('a.' + x)）按「家族」登记：插值处换成通配，
 * 得到能匹配整个家族的模式。字面量扫描看不到它们，这里至少保证每个家族在中英目录里都有、且中英两边一样多。
 */
const dynamicKeyFamilies = (): Map<string, RegExp> => {
  const families = new Map<string, RegExp>();
  const add = (source: string, pattern: string): void => {
    families.set(source, new RegExp(`^${pattern}$`));
  };
  for (const content of sourceFiles()) {
    for (const match of content.matchAll(/(?:^|[^A-Za-z0-9_])t\(`((?:[^`\\]|\\.)*)`(?=\s*[,)])/g))
      if (match[1].includes('${'))
        add(
          match[1],
          match[1]
            .split(/\$\{[^}]*\}/)
            .map(escapeRegExp)
            .join('.+')
        );
    for (const match of content.matchAll(/(?:^|[^A-Za-z0-9_])t\('((?:[^'\\]|\\.)*)'\s*\+/g))
      add(`${match[1]}…`, `${escapeRegExp(match[1])}.+`);
  }
  return families;
};

describe('desktop 目录覆盖门禁', () => {
  const en = new Set([
    ...Object.keys(DESKTOP_MESSAGES_EN),
    ...Object.keys(HELP_EN),
    ...Object.keys(ABOUT_EN),
    ...Object.keys(EXTERNAL_CONTENT_EN),
    ...Object.keys(BOOKS_EN),
    ...Object.keys(CALCULATOR_EN),
    ...Object.keys(CODING_EN),
    ...Object.keys(DISK_UTILITY_EN),
    ...Object.keys(LOCAL_CHAT_EN),
    ...Object.keys(PHOTOS_EN),
    ...Object.keys(PODCASTS_EN),
    ...Object.keys(REMOTE_FILES_EN),
    ...Object.keys(REMOTE_TERMINAL_EN),
    ...Object.keys(SETTINGS_EN),
    ...Object.keys(SHELF_EN),
    ...Object.keys(APP_STORE_EN),
    ...Object.keys(MAPS_EN),
    ...Object.keys(PREVIEW_EN),
    ...Object.keys(SAFARI_EN),
    ...Object.keys(TEXTEDIT_EN),
    ...Object.keys(TARGETS_EN),
    ...Object.keys(VOICE_EN)
  ]);
  const zh = new Set([
    ...Object.keys(DESKTOP_MESSAGES_ZH),
    ...Object.keys(HELP_ZH),
    ...Object.keys(ABOUT_ZH),
    ...Object.keys(EXTERNAL_CONTENT_ZH),
    ...Object.keys(BOOKS_ZH),
    ...Object.keys(CALCULATOR_ZH),
    ...Object.keys(CODING_ZH),
    ...Object.keys(DISK_UTILITY_ZH),
    ...Object.keys(LOCAL_CHAT_ZH),
    ...Object.keys(PHOTOS_ZH),
    ...Object.keys(PODCASTS_ZH),
    ...Object.keys(REMOTE_FILES_ZH),
    ...Object.keys(REMOTE_TERMINAL_ZH),
    ...Object.keys(SETTINGS_ZH),
    ...Object.keys(SHELF_ZH),
    ...Object.keys(APP_STORE_ZH),
    ...Object.keys(MAPS_ZH),
    ...Object.keys(PREVIEW_ZH),
    ...Object.keys(SAFARI_ZH),
    ...Object.keys(TEXTEDIT_ZH),
    ...Object.keys(TARGETS_ZH),
    ...Object.keys(VOICE_ZH)
  ]);

  it('源码里 t() 用到的每个 key 都同时存在于中英目录', () => {
    const missing = [...usedKeys()].filter(key => !en.has(key) || !zh.has(key)).sort();
    expect(missing).toEqual([]);
  });

  it('运行时拼出来的 key 按家族检查：每个家族在中英目录里都有，且中英两边登记的成员一致', () => {
    const families = dynamicKeyFamilies();
    expect(families.size).toBeGreaterThan(0);
    const members = (keys: Set<string>, pattern: RegExp): string[] => [...keys].filter(key => pattern.test(key)).sort();
    const broken = [...families]
      .filter(([, pattern]) => {
        const english = members(en, pattern);
        return !english.length || english.join('\n') !== members(zh, pattern).join('\n');
      })
      .map(([source]) => source)
      .sort();
    expect(broken).toEqual([]);
  });

  it('壳层保留启动台名称与帮助窗口共用的完成按钮', () => {
    for (const catalog of [DESKTOP_MESSAGES_EN, DESKTOP_MESSAGES_ZH]) {
      expect(Object.keys(catalog).filter(key => key.startsWith('apps.about.'))).toEqual([
        'apps.about.done',
        'apps.about.name'
      ]);
      expect(Object.keys(catalog).filter(key => key.startsWith('apps.calculator.'))).toEqual(['apps.calculator.name']);
    }
  });

  it('备份面板专用的恢复提示不进入开机目录', () => {
    for (const catalog of [DESKTOP_MESSAGES_EN, DESKTOP_MESSAGES_ZH]) {
      expect(catalog['error.backup.incompatibleVersion']).toBeUndefined();
      expect(catalog['error.backup.invalidArchive']).toBeUndefined();
      expect(catalog['error.backup.nativeWriteDenied']).toBeUndefined();
      expect(catalog['error.backup.storageFull']).toBeUndefined();
    }
  });

  it('应用清单的每个 nameKey 都同时存在于中英目录', () => {
    const en = new Set(Object.keys(DESKTOP_MESSAGES_EN));
    const zh = new Set(Object.keys(DESKTOP_MESSAGES_ZH));
    const missing = Object.values(DESKTOP_APP_MANIFESTS)
      .flatMap(manifest => (manifest.nameKey ? [manifest.nameKey] : []))
      .filter(key => !en.has(key) || !zh.has(key))
      .sort();
    expect(missing).toEqual([]);
  });
});
