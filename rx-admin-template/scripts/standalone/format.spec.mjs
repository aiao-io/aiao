import assert from 'node:assert/strict';
import { it } from 'node:test';
import { workspaceRoot } from '../../deploy/scripts/lib/paths.mjs';
import { formatChanged } from './format.mjs';

it('改过的文件按仓库的格式整理，没改过的与不检查格式的原样留着', async () => {
  const before = new Map([
    ['kept.mjs', 'const  a = "1"'],
    ['edited.mjs', "const list = ['a',\n 'b'];\n"],
    ['pnpm-lock.yaml', "a:   '1'\n"],
    ['.nvmrc', '26\n']
  ]);
  const after = new Map(before)
    .set('edited.mjs', "const list = [\n 'b'];\n")
    .set('pnpm-lock.yaml', "a:   '2'\n")
    .set('.nvmrc', '27\n')
    .set('new.json', '{"a":1}');
  const formatted = await formatChanged(after, before, workspaceRoot);
  assert.deepEqual(Object.fromEntries(formatted), {
    'kept.mjs': 'const  a = "1"',
    'edited.mjs': "const list = ['b'];\n",
    'pnpm-lock.yaml': "a:   '2'\n",
    '.nvmrc': '27\n',
    'new.json': '{ "a": 1 }\n'
  });
});
