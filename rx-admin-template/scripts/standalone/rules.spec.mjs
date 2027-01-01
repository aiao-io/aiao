import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyRules, editJson, replaceEach } from './rules.mjs';

const files = () => new Map(Object.entries({ 'a.json': '{ "x": 1 }', 'b.ts': 'one two', 'c/d.ts': 'two' }));

describe('改写规则', () => {
  it('按文件名或按样式选文件，只改选中的，不动传进来的那一份', () => {
    const before = files();
    const after = applyRules(before, [
      { reason: '改一个', files: ['b.ts'], edit: text => text.replace('one', '1') },
      { reason: '改一类', files: /\.ts$/, edit: text => text.replace('two', '2') }
    ]);
    assert.deepEqual([...after.values()], ['{ "x": 1 }', '1 2', '2']);
    assert.deepEqual(before, files());
  });

  it('返回 undefined 就是删掉这个文件；二进制文件不交给规则', () => {
    const before = files().set('logo.png', Buffer.from([0, 1]));
    const after = applyRules(before, [{ reason: '去掉', files: /./, edit: () => undefined }]);
    assert.deepEqual([...after.keys()], ['logo.png']);
  });

  it('写明的文件每个都要改到，按样式选的至少改到一个：没改到就报错，规则不会悄悄过时', () => {
    const idle = (list, edit) => () => applyRules(files(), [{ reason: '少一层', files: list, edit }]);
    assert.throws(
      idle(['b.ts', 'gone.ts'], text => `${text}!`),
      /少一层：gone\.ts/
    );
    assert.throws(
      idle(['b.ts', 'c/d.ts'], text => text.replace('one', '1')),
      /少一层：c\/d\.ts/
    );
    assert.throws(
      idle(/\.css$/, text => text),
      /少一层：\/\\\.css\$\//
    );
  });

  it('逐处替换的每一处都要找得到', () => {
    const edit = replaceEach([
      ['one', '1'],
      [/two/g, '2']
    ]);
    assert.equal(edit('one two two'), '1 2 2');
    assert.throws(() => edit('one'), /two/);
  });

  it('JSON 改完没有变化时原样留着，不重排', () => {
    assert.equal(editJson(value => value)('{ "x": 1 }'), '{ "x": 1 }');
    assert.equal(editJson(value => ({ ...value, y: 2 }))('{ "x": 1 }'), '{\n  "x": 1,\n  "y": 2\n}\n');
  });
});
