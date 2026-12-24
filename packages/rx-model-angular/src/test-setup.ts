import '@angular/compiler';

import { getTestBed } from '@angular/core/testing';
import { BrowserTestingModule, platformBrowserTesting } from '@angular/platform-browser/testing';
import { beforeEach } from 'vitest';

// zoneless 由各 spec 的 `TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] })`
// 提供——`initTestEnvironment` 的第三个参数是 `TestEnvironmentOptions`，没有 `providers` 键，
// 此前写在那里的 `provideZonelessChangeDetection()` 被静默忽略
const testBed = getTestBed();

// 标了 `@vitest-environment node` 的 spec 测服务端渲染，由它自己建服务端平台：浏览器平台先建会占住全局的 DOM 适配器
if (typeof document !== 'undefined' && !testBed.platform) {
  testBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting(), {
    teardown: { destroyAfterEach: true }
  });
}

beforeEach(() => testBed.resetTestingModule());
