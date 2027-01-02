/**
 * 产物里带着 Emscripten 运行时代码的适配器，包根的 LICENSE 要附上它的许可证全文。上游不一定带着这份声明，wa-sqlite 就没写。
 *
 * `rx-adapter-sqliteai` 不在内：它的产物按包名引用 @sqliteai/sqlite-wasm，不带上游的代码（`sqliteai-bundle.mjs`）。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const PACKAGES = join(import.meta.dirname, '../../packages');

/** emscripten-core/emscripten 仓库根 LICENSE 去掉末尾空行后的 SHA-256，3.1.64、4.0.13 与 main 都是同一份。 */
const EMSCRIPTEN_LICENSE_SHA256 = '51aea7641f81d560eb039bc97ce35e2517e2656fe8731eb49ce6a18498eb22fe';

const licenseOf = name => readFileSync(join(PACKAGES, name, 'LICENSE'), 'utf8');

for (const name of ['rx-adapter-sqlite', 'rx-adapter-wa-sqlite']) {
  test(`${name} 的 LICENSE 里有 Emscripten 的许可证全文`, () => {
    const text = /^Emscripten is available under 2 licenses[^]*?(?=\n---\n|$(?![^]))/m.exec(licenseOf(name));
    assert.ok(text, 'LICENSE 里没有 Emscripten 的许可证');
    assert.equal(createHash('sha256').update(`${text[0].trimEnd()}\n`).digest('hex'), EMSCRIPTEN_LICENSE_SHA256);
  });
}
