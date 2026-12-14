import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { AdminPlatformConfigComponent } from './admin-platform-config';
import { ProductRequestError } from './product-client';

afterEach(() => TestBed.resetTestingModule());

async function render(admin: (path: string, method?: string) => Promise<unknown>) {
  const fixture = TestBed.createComponent(AdminPlatformConfigComponent);
  fixture.componentRef.setInput('client', { admin });
  fixture.autoDetectChanges();
  const root: HTMLElement = fixture.nativeElement;
  const button = (label: string) => {
    const found = Array.from(root.querySelectorAll('button')).find(item => item.textContent?.trim() === label);
    expect(found, label).toBeDefined();
    return found!;
  };
  await fixture.whenStable();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(root.querySelector('textarea')).not.toBeNull();
  });
  const enter = (name: string, value: string) => {
    const field = root.querySelector<HTMLTextAreaElement>(`textarea[name="${name}"]`)!;
    field.value = value;
    field.dispatchEvent(new Event('input'));
  };
  return { fixture, root, button, enter };
}

it('按模型和媒体能力核对整份替换，取消保留输入，确认才提交预览的修订', async () => {
  const capability = { providerInstanceId: 'demo', providerRevision: 1, modelId: 'voice', operation: 'text-to-speech' };
  const catalog = { revision: 7, models: [{ id: 'keep' }, { id: 'remove' }], capabilities: [capability] };
  const admin = vi.fn(async (_path: string, method?: string) => (method === 'PUT' ? { revision: 8 } : catalog));
  const { fixture, root, button, enter } = await render(admin);
  const models = [{ id: 'keep', apiKey: 'private-test-key' }, { id: 'add' }];
  enter('modelsJson', JSON.stringify(models));
  enter('capabilitiesJson', '[]');
  button('预览变更').click();
  await fixture.whenStable();
  const preview = root.querySelector('[aria-label="目录变更预览"]')!;
  expect(preview.textContent).toMatch(/新增[^]*add/);
  expect(preview.textContent).toMatch(/保留[^]*keep/);
  expect(preview.textContent).toMatch(/移除[^]*remove/);
  expect(preview.textContent).toContain('voice');
  expect(preview.textContent).not.toContain('private-test-key');
  button('返回编辑').click();
  await fixture.whenStable();
  expect(admin).toHaveBeenCalledTimes(1);
  expect(root.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(JSON.stringify(models));
  button('预览变更').click();
  await fixture.whenStable();
  button('确认保存并启用').click();
  await fixture.whenStable();
  expect(admin).toHaveBeenCalledWith('platform-config', 'PUT', {
    revision: 7,
    requestId: expect.any(String),
    models,
    capabilities: []
  });
});

it('图片目录为空时可以只粘贴 MiniMax 配置并预览', async () => {
  const admin = vi.fn(async () => ({ revision: 0, models: [], capabilities: [] }));
  const { root, fixture, button, enter } = await render(admin);
  const config = readFileSync(resolve(import.meta.dirname, '../../../api/examples/minimax-tts.json'), 'utf8');
  enter('capabilitiesJson', config);
  button('预览变更').click();
  await fixture.whenStable();
  expect(root.querySelector('[role="alert"]')?.textContent).toBeUndefined();
  expect(root.querySelector('[aria-label="目录变更预览"]')?.textContent).toContain('minimax-speech-hd');
  expect(admin).toHaveBeenCalledTimes(1);
});

it('只编辑媒体目录时预览保留图片模型，保存时只提交媒体目录内容', async () => {
  const catalog = { revision: 1, models: [{ id: 'existing', credentialsConfigured: true }], capabilities: [] };
  const admin = vi.fn(async (_path: string, method?: string) => (method === 'PUT' ? { revision: 2 } : catalog));
  const { root, fixture, button, enter } = await render(admin);
  const config = readFileSync(resolve(import.meta.dirname, '../../../api/examples/minimax-tts.json'), 'utf8');
  enter('capabilitiesJson', config);
  button('预览变更').click();
  await fixture.whenStable();
  expect(root.querySelector('[aria-label="目录变更预览"]')?.textContent).toMatch(/保留[^]*existing[^]*移除（0）/);
  button('确认保存并启用').click();
  await fixture.whenStable();
  expect(admin).toHaveBeenCalledWith('platform-config', 'PUT', {
    revision: 1,
    requestId: expect.any(String),
    models: null,
    capabilities: JSON.parse(config)
  });
});

it.each([
  ['  ', '', '请至少填写一份目录'],
  ['{}', '[]', '图片模型 JSON 必须是数组'],
  ['{', '[]', '图片模型 JSON 有语法错误'],
  ['[]', '[{"apiKey":"fixture-key",}]', 'ASR / TTS / 音乐 / 视频 JSON 有语法错误'],
  ['[null]', '[]', '平台配置目录无效'],
  ['[{}]', '[]', '每个图片模型都需要填写 id'],
  ['[{"id":"same"},{"id":"same"}]', '[]', '重复'],
  ['[]', '[{}]', '每项媒体能力都需要填写']
])('无效输入不能进入保存步骤 %s %s', async (models, capabilities, reason) => {
  const admin = vi.fn(async () => ({ revision: 0, models: [], capabilities: [] }));
  const { fixture, root, button, enter } = await render(admin);
  enter('modelsJson', models);
  enter('capabilitiesJson', capabilities);
  button('预览变更').click();
  await fixture.whenStable();
  const error = root.querySelector('[role="alert"]')?.textContent;
  expect(error).toContain(reason);
  expect(error).not.toContain('fixture-key');
  expect(root.querySelector('[aria-label="目录变更预览"]')).toBeNull();
  expect(admin).toHaveBeenCalledTimes(1);
});

it('版本冲突后保留输入并重新读取，在新目录上重新核对移除项', async () => {
  let revision = 1;
  const admin = vi.fn(async (_path: string, method?: string) => {
    if (method === 'PUT') {
      revision = 2;
      throw new ProductRequestError(409, '版本冲突');
    }
    return { revision, models: revision === 1 ? [] : [{ id: 'other-admin-model' }], capabilities: [] };
  });
  const { root, fixture, button, enter } = await render(admin);
  enter('modelsJson', '[]');
  enter('capabilitiesJson', '[]');
  button('预览变更').click();
  await fixture.whenStable();
  button('确认保存并启用').click();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('配置版本已变化');
  });
  expect(button('预览变更').disabled).toBe(true);
  button('重新读取').click();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(button('预览变更').disabled).toBe(false);
  });
  button('预览变更').click();
  await fixture.whenStable();
  expect(root.querySelector('[aria-label="目录变更预览"]')?.textContent).toMatch(/移除[^]*other-admin-model/);
});

it('保存回执成功但重新读取失败时提示重新读取，避免重复提交', async () => {
  const admin = vi
    .fn()
    .mockResolvedValueOnce({ revision: 0, models: [], capabilities: [] })
    .mockResolvedValueOnce({ revision: 1 })
    .mockRejectedValueOnce(new Error('目录读取失败'));
  const { root, fixture, button, enter } = await render(admin);
  enter('modelsJson', '[]');
  enter('capabilitiesJson', '[]');
  button('预览变更').click();
  await fixture.whenStable();
  button('确认保存并启用').click();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(root.querySelector('[role="status"]')?.textContent).toContain('已保存，但目录刷新失败');
  });
  expect(root.querySelector('[role="alert"]')?.textContent).toContain('目录读取失败');
  expect(button('预览变更').disabled).toBe(true);
  expect(admin).toHaveBeenCalledTimes(3);
});

it('首次读取的目录缺少修订号时阻止预览，重新读取成功后可以核对', async () => {
  const admin = vi
    .fn()
    .mockResolvedValueOnce({ models: [], capabilities: [] })
    .mockResolvedValueOnce({ revision: 3, models: [{ id: 'current' }], capabilities: [] });
  const { root, fixture, button, enter } = await render(admin);
  expect(root.querySelector('[role="alert"]')?.textContent).toContain('平台配置回执无效');
  expect(button('预览变更').disabled).toBe(true);
  button('重新读取').click();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(button('预览变更').disabled).toBe(false);
  });
  enter('modelsJson', '[]');
  enter('capabilitiesJson', '[]');
  button('预览变更').click();
  await fixture.whenStable();
  expect(root.querySelector('[aria-label="目录变更预览"]')?.textContent).toMatch(/移除[^]*current/);
});

it('已有 TTS 时单独新增 ASR，改积分保留密钥，确认删除只提交目标身份', async () => {
  const storedTts = {
    modelId: 'minimax-speech-hd',
    operation: 'text-to-speech',
    label: '已有 MiniMax 配音',
    credentialsConfigured: true
  };
  const catalog = { revision: 3, models: [], capabilities: [storedTts] as Record<string, unknown>[] };
  const commands: Record<string, unknown>[] = [];
  const admin = vi.fn(async (path: string, method?: string, body?: Record<string, unknown>) => {
    if (method !== 'PUT' || !body) return structuredClone(catalog);
    expect(path).toBe('platform-capability');
    expect(body['revision']).toBe(catalog.revision);
    const entry = body['entry'] as Record<string, unknown>;
    const action = body['action'];
    const target = {
      providerInstanceId: '20000000-0000-4000-8000-000000000002',
      providerRevision: action === 'delete' ? 2 : 1,
      modelId: 'asr-1.0',
      operation: 'speech-to-text'
    };
    if (action === 'create') {
      expect(Boolean(entry['apiKey'])).toBe(true);
      expect('providerInstanceId' in entry || 'providerRevision' in entry).toBe(false);
      expect(entry['input']).toEqual({ mediaTypes: ['audio/wav'], maxBytes: 16 * 1024 * 1024, maxDurationMs: 500000 });
      const { label, kind, credits, input, parameters, output } = entry;
      catalog.capabilities.push({
        ...target,
        label,
        kind,
        credits,
        input,
        parameters,
        output,
        credentialsConfigured: true
      });
    } else {
      expect(entry['target']).toEqual(target);
      if (action === 'update') {
        expect(entry['changes']).toEqual({ credits: 5 });
        Object.assign(catalog.capabilities[1], { credits: 5, providerRevision: 2 });
      } else {
        expect(action).toBe('delete');
        expect(entry).not.toHaveProperty('changes');
        catalog.capabilities.pop();
      }
    }
    commands.push({ action });
    return { revision: ++catalog.revision };
  });
  const { fixture, root, button } = await render(admin);
  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  button('新增能力').click();
  await settle();
  const fill = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
  };
  expect(root.querySelector<HTMLInputElement>('[name="upstreamModel"]')?.value).toBe('asr-1.0');
  expect(root.querySelector<HTMLInputElement>('[name="providerPath"]')?.value).toBe('/speech_to_text');
  fill(root.querySelector<HTMLInputElement>('input[type=password]')!, crypto.randomUUID());
  button('保存能力').click();
  await settle();
  expect(commands.map(value => value['action'])).toEqual(['create']);
  button('重新读取').click();
  await settle();
  const asrRow = () => Array.from(root.querySelectorAll('tr')).find(row => row.textContent?.includes('asr-1.0'))!;
  asrRow().querySelector<HTMLButtonElement>('button')!.click();
  await settle();
  expect(root.textContent).toContain('密钥已配置');
  expect(root.querySelector('input[type=password]')).toBeNull();
  const field = Array.from(root.querySelectorAll('fieldset')).find(item =>
    item.querySelector('legend')?.textContent?.includes('每次积分')
  )!;
  fill(field.querySelector('input')!, '5');
  button('保存能力').click();
  await settle();
  expect(commands.map(value => value['action'])).toEqual(['create', 'update']);
  asrRow().querySelectorAll<HTMLButtonElement>('button')[1].click();
  await settle();
  expect(commands).toHaveLength(2);
  button('确认删除').click();
  await settle();
  expect(commands.map(value => value['action'])).toEqual(['create', 'update', 'delete']);
  expect(asrRow()).toBeUndefined();
  expect(root.querySelector('table')?.textContent).toContain('minimax-speech-hd');
});

it('单条删除回执丢失时，重试沿用原请求 ID；遇到冲突须重新读取', async () => {
  const row = { providerInstanceId: 'demo', providerRevision: 1, modelId: 'voice', operation: 'text-to-speech' };
  const catalog = { revision: 1, models: [], capabilities: [row] };
  const ids: string[] = [];
  const admin = vi.fn(async (_path: string, method?: string, body?: { requestId: string }) => {
    if (method !== 'PUT' || !body) return catalog;
    ids.push(body.requestId);
    if (ids.length === 1) throw new Error('连接中断');
    throw new ProductRequestError(409, '冲突');
  });
  const { fixture, root, button } = await render(admin);
  button('删除').click();
  await fixture.whenStable();
  button('确认删除').click();
  await fixture.whenStable();
  expect(root.querySelector('[role=alert]')?.textContent).toContain('重试');
  button('确认删除').click();
  await fixture.whenStable();
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
  expect(root.querySelector('[role=alert]')?.textContent).toContain('重新读取');
  expect(button('新增能力').disabled).toBe(true);
  button('重新读取').click();
  await fixture.whenStable();
  expect(button('新增能力').disabled).toBe(false);
});

it('未修正的小数积分不能按旧积分保存，改成整数后可重试', async () => {
  let writes = 0;
  const catalog = { revision: 0, models: [], capabilities: [] };
  const { fixture, root, button } = await render(async (_path, method) => {
    if (method !== 'PUT') return catalog;
    writes++;
    return { revision: 1 };
  });
  button('新增能力').click();
  await fixture.whenStable();
  const key = root.querySelector<HTMLInputElement>('input[type=password]')!;
  key.value = crypto.randomUUID();
  key.dispatchEvent(new Event('input'));
  const field = Array.from(root.querySelectorAll('fieldset')).find(
    item => item.querySelector('legend')?.textContent?.includes('每次积分') && item.classList.contains('fieldset')
  )!;
  const credits = field.querySelector('input')!;
  credits.value = '1.5';
  credits.dispatchEvent(new Event('input', { bubbles: true }));
  button('保存能力').click();
  await fixture.whenStable();
  expect(writes).toBe(0);
  expect(root.querySelector('[role=alert]')?.textContent).toContain('每次积分');
  credits.value = '3';
  credits.dispatchEvent(new Event('input', { bubbles: true }));
  button('保存能力').click();
  await fixture.whenStable();
  expect(writes).toBe(1);
});

it('MiniMax 转写接口路径带末尾斜杠时照样限制 500 秒，并按去掉末尾斜杠的路径保存', async () => {
  const entries: Record<string, unknown>[] = [];
  const catalog = { revision: 0, models: [], capabilities: [] };
  const { fixture, root, button } = await render(async (_path, method, body?: Record<string, unknown>) => {
    if (method !== 'PUT' || !body) return catalog;
    entries.push(body['entry'] as Record<string, unknown>);
    return { revision: 1 };
  });
  button('新增能力').click();
  await fixture.whenStable();
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  type(root.querySelector<HTMLInputElement>('[name="providerPath"]')!, '/speech_to_text/');
  type(root.querySelector<HTMLInputElement>('input[type=password]')!, crypto.randomUUID());
  const duration = Array.from(root.querySelectorAll('fieldset'))
    .find(item => item.querySelector('legend')?.textContent?.includes('输入时长上限'))!
    .querySelector('input')!;
  type(duration, '600000');
  button('保存能力').click();
  await fixture.whenStable();
  expect(entries).toHaveLength(0);
  expect(root.querySelector('[role=alert]')?.textContent).toContain('500 秒');
  type(duration, '500000');
  button('保存能力').click();
  await fixture.whenStable();
  expect(entries).toHaveLength(1);
  expect(entries[0]['path']).toBe('/speech_to_text');
});
