import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('Media 在下载依赖前为 Supabase 预留固定端口，并保留 runner 原有预留', async () => {
  const workflow = await readFile(new URL('../../.github/workflows/aiao-media.yml', import.meta.url), 'utf8');
  const setup = workflow.indexOf('uses: ./.github/actions/setup-workspace');
  assert.ok(setup > 0);
  const beforeSetup = workflow.slice(0, setup);
  assert.match(beforeSetup, /aiao-media\/infra\/supabase\/ports\.env/);
  assert.match(beforeSetup, /sysctl -n net\.ipv4\.ip_local_reserved_ports/);
  assert.match(beforeSetup, /sysctl -w "net\.ipv4\.ip_local_reserved_ports=\$\{reserved:\+\$reserved,\}\$ports"/);
});
