/**
 * ADMIN-US-226 测试专用页的入口：把各项验证的页内例程挂到 `window.validation`，Playwright 的验证用例经 `page.evaluate()` 调用。
 * 用 esbuild 打包（协作包的 `scripts/build-validation-page.mjs`），只在验证项目运行时由它的 `scripts/browser-server.mjs` 另开端口托管。
 */
import {
  v10Close,
  v10HoldWrite,
  v10MainLoop,
  v10Mount,
  v10MountExisting,
  v10Open,
  v10OpenLocal,
  v10ReadCheckout,
  v10ReleaseWrite,
  v10Seen,
  v10Setup,
  v10SharedMainNames,
  v10Upload,
  v10WorktreeLoop,
  v10WriteAssets,
  v10WriteFootprint
} from './v10.js';
import { runV2 } from './v2.js';
import { v3Close, v3Open, v3Pull, v3Save, v3Setup, v3Verify } from './v3.js';
import { runV4 } from './v4.js';
import { runV5Browser } from './v5.js';
import { v7Check, v7Hold, v7HoldRelease, v7Prepare } from './v7.js';
import { runV8 } from './v8.js';
import { v9BackupWhileOtherTabOpen, v9Hold, v9Prepare, v9Release, v9Run } from './v9.js';

const validation = {
  runV2,
  v3Open,
  v3Close,
  v3Setup,
  v3Save,
  v3Pull,
  v3Verify,
  runV4,
  runV5Browser,
  v7Prepare,
  v7Check,
  v7Hold,
  v7HoldRelease,
  runV8,
  v9Prepare,
  v9Run,
  v9Hold,
  v9Release,
  v9BackupWhileOtherTabOpen,
  v10Open,
  v10OpenLocal,
  v10Setup,
  v10Mount,
  v10MountExisting,
  v10ReadCheckout,
  v10MainLoop,
  v10WorktreeLoop,
  v10Seen,
  v10Upload,
  v10HoldWrite,
  v10ReleaseWrite,
  v10SharedMainNames,
  v10WriteAssets,
  v10WriteFootprint,
  v10Close
};
export type ValidationApi = typeof validation;
(globalThis as unknown as { validation: ValidationApi }).validation = validation;
document.body.dataset['ready'] = 'true';
