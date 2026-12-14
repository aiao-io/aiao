import { createRelayTaskToken, openRelayResult, relayResultKey } from '@aiao-media/api-contracts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import minimaxTtsConfig from '../examples/minimax-tts.json' with { type: 'json' };
import { validatePlatformConfiguration } from '../src/admin-platform-config.ts';
import worker from '../src/local-first-worker.ts';
import { fixtureMediaEnvironment, fixtureWav } from '../src/media-fixtures.ts';
import { RelayTask } from '../src/relay-task.ts';
import { durableObjectNamespace, r2Bucket } from './cloudflare-stand-ins.mjs';
import { fixtureModel, platformFixture } from './fixtures/platform-fixture.ts';

const origin = 'https://app.example.test';
const evil = 'https://evil.example.test';
const provider = 'https://provider.example.test/v1';
const minimax = 'https://api.minimax.cn/v1';
const imageEditModel = {
  ...fixtureModel,
  id: 'gpt-edit',
  model: 'new-gpt-image-model',
  sizes: ['1024x1024'],
  aspectRatios: ['1:1'],
  qualities: ['high'],
  counts: [1],
  supportsImageEditing: true
};
const image = { model: 'standard', prompt: 'test forest', n: 1, size: '1024x1024' };
const result = { data: [{ b64_json: 'private-fixture-image' }] };
const day = 24 * 60 * 60 * 1000;

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function setup(context, upstream = () => Response.json(result)) {
  const calls = [];
  const fixture = platformFixture();
  Object.assign(fixture.env, {
    MEDIA_PLATFORM_MODELS: JSON.stringify([
      fixtureModel,
      imageEditModel,
      { ...fixtureModel, id: 'minimax', baseUrl: minimax, model: 'image-01' }
    ]),
    ALLOWED_PROVIDER_BASE_URLS: JSON.stringify([provider, minimax])
  });
  context.mock.method(globalThis, 'fetch', fixture.backendFetch);
  const env = {
    ...fixture.env,
    ASSETS: { fetch: () => new Response('static application') },
    RELAY_RESULTS: r2Bucket()
  };
  env.RELAY_TASKS = durableObjectNamespace(
    ctx =>
      new RelayTask(ctx, env, async (url, init) => {
        calls.push({ url, init });
        return upstream(url, init);
      }),
    { autoAlarms: false }
  );
  const task = { id: crypto.randomUUID(), token: createRelayTaskToken() };
  const name = `relay-task:${task.id}`;
  const send = (method, path = '', { token = task.token, headers = {}, data } = {}) =>
    worker.fetch(
      new Request(`${origin}/api/relay/tasks/${task.id}${path}`, {
        method,
        headers: {
          ...(method === 'GET' ? {} : { origin }),
          'x-relay-task-token': token,
          ...(data ? { 'content-type': 'application/json', authorization: 'Bearer fixture-session' } : {}),
          ...headers
        },
        ...(data ? { body: JSON.stringify(data) } : {})
      }),
      env
    );
  return {
    env,
    calls,
    task,
    name,
    create: (data = image, headers = {}) => send('PUT', '', { data, headers }),
    status: ({ wait, ...options } = {}) => send('GET', wait ? `?wait=${wait}` : '', options),
    result: options => send('GET', '/result', options),
    abandon: options => send('POST', '/abandon', options),
    remove: options => send('DELETE', '', options),
    view: async () => (await send('GET')).json(),
    settled: () => env.RELAY_TASKS.settled(name)
  };
}

function mediaSetup(
  context,
  upstream = () =>
    new Response(fixtureWav(), {
      headers: { 'content-type': 'audio/wav', 'x-provider-request-id': 'media-provider-request-01' }
    }),
  capabilities
) {
  const calls = [];
  const fixture = platformFixture();
  const media = fixtureMediaEnvironment();
  Object.assign(fixture.env, media);
  if (capabilities) fixture.env.MEDIA_PLATFORM_CAPABILITIES = JSON.stringify(capabilities);
  context.mock.method(globalThis, 'fetch', fixture.backendFetch);
  const env = {
    ...fixture.env,
    ASSETS: { fetch: () => new Response('static application') },
    RELAY_RESULTS: r2Bucket()
  };
  env.RELAY_TASKS = durableObjectNamespace(
    ctx =>
      new RelayTask(ctx, env, async (url, init) => {
        calls.push({ url, init });
        return upstream(url, init);
      }),
    { autoAlarms: false }
  );
  const task = { id: crypto.randomUUID(), token: createRelayTaskToken() };
  const name = `relay-task:${task.id}`;
  const send = (method, path = '', { token = task.token, headers = {}, data } = {}) =>
    worker.fetch(
      new Request(`${origin}/api/relay/tasks/${task.id}${path}`, {
        method,
        headers: {
          ...(method === 'GET' ? {} : { origin }),
          'x-relay-task-token': token,
          ...(data ? { 'content-type': 'application/json', authorization: 'Bearer fixture-session' } : {}),
          ...headers
        },
        ...(data ? { body: JSON.stringify(data) } : {})
      }),
      env
    );
  return {
    env,
    calls,
    task,
    name,
    create: data => send('PUT', '', { data }),
    confirm: () => send('POST', '/confirm'),
    status: options => send('GET', options?.wait ? `?wait=${options.wait}` : '', options),
    result: options => send('GET', '/result', options),
    view: async () => (await send('GET')).json(),
    settled: () => env.RELAY_TASKS.settled(name)
  };
}

const miniMaxSpeech = { ...minimaxTtsConfig[0], apiKey: 'fixture-tts-key' };
const miniMaxWav = new Uint8Array(
  readFileSync(new URL('../../../packages/api-contracts/tests/fixtures/minimax-tts.wav', import.meta.url))
);
const speechRequest = {
  kind: 'audio',
  operation: 'text-to-speech',
  providerInstanceId: miniMaxSpeech.providerInstanceId,
  providerRevision: miniMaxSpeech.providerRevision,
  modelId: miniMaxSpeech.modelId,
  language: 'zh-CN',
  voiceId: 'male-qn-qingse',
  speed: 1.2,
  text: '今天测试的是青色雨伞'
};

test('后台配音配置通过校验，页面任务向 MiniMax 提交所选参数并取回可播放 WAV', async context => {
  const wav = miniMaxWav;
  const envelope = {
    base_resp: { status_code: 0 },
    data: { status: 2, audio: Buffer.from(wav).toString('hex') },
    trace_id: 'minimax-tts-request'
  };
  const config = validatePlatformConfiguration([], [miniMaxSpeech]);
  const t = mediaSetup(context, () => Response.json(envelope), config.capabilities);
  assert.equal((await t.create(speechRequest)).status, 202);
  await t.settled();
  assert.equal(t.calls[0].url, 'https://api.minimax.cn/v1/t2a_v2');
  assert.equal(t.calls[0].init.headers.authorization, 'Bearer fixture-tts-key');
  assert.deepEqual(JSON.parse(t.calls[0].init.body), {
    model: 'speech-2.8-hd',
    text: speechRequest.text,
    stream: false,
    output_format: 'hex',
    language_boost: 'Chinese',
    voice_setting: { voice_id: speechRequest.voiceId, speed: 1.2 },
    audio_setting: { sample_rate: 32000, channel: 1, format: 'wav' }
  });
  const view = await t.view();
  assert.equal(view.status, 'received');
  assert.equal(view.result.durationMs, 848);
  assert.equal(view.result.bytes, 55406);
  assert.equal(view.providerRequestId, 'minimax-tts-request');
  const sealed = new Uint8Array(await (await t.result()).arrayBuffer());
  assert.deepEqual(await openRelayResult(await relayResultKey(t.task.token, t.task.id, 'decrypt'), sealed), wav);
  assert.equal((await t.create(speechRequest)).status, 200);
  assert.ok((await t.confirm()).ok);
  assert.ok((await t.confirm()).ok);
  assert.equal((await t.view()).creditState, 'charged');
  assert.equal(t.calls.length, 1);
});

test('MiniMax 配音接口路径带末尾斜杠时按规范路径走原生协议', async context => {
  const envelope = {
    base_resp: { status_code: 0 },
    data: { status: 2, audio: Buffer.from(miniMaxWav).toString('hex') },
    trace_id: 'minimax-tts-request'
  };
  const config = validatePlatformConfiguration([], [{ ...miniMaxSpeech, path: '/t2a_v2/' }]);
  const t = mediaSetup(context, () => Response.json(envelope), config.capabilities);
  assert.equal((await t.create(speechRequest)).status, 202);
  await t.settled();
  assert.equal(t.calls[0].url, 'https://api.minimax.cn/v1/t2a_v2');
  const body = JSON.parse(t.calls[0].init.body);
  assert.deepEqual(body.voice_setting, { voice_id: speechRequest.voiceId, speed: 1.2 });
  assert.equal(body.output_format, 'hex');
  assert.equal((await t.view()).status, 'received');
});

const miniMaxAsr = {
  ...JSON.parse(fixtureMediaEnvironment().MEDIA_PLATFORM_CAPABILITIES).capabilities.find(
    item => item.operation === 'speech-to-text'
  ),
  protocol: 'minimax',
  path: '/speech_to_text',
  model: 'asr-1.0',
  parameters: { languages: ['zh', 'en', 'en-US'] }
};

async function submitMiniMaxAsr(context, wav, language, path = miniMaxAsr.path) {
  const t = mediaSetup(context, () => Response.json({ text: '转写文本', duration: 0.2, trace_id: 'asr_01' }), [
    { ...miniMaxAsr, path }
  ]);
  t.env.MEDIA_INPUTS = r2Bucket();
  const uploaded = await worker.fetch(
    new Request(`${origin}/api/media/inputs`, {
      method: 'POST',
      headers: { origin, authorization: 'Bearer fixture-session', 'content-type': 'audio/wav' },
      body: wav
    }),
    t.env
  );
  assert.equal(uploaded.status, 201);
  const accepted = await t.create({
    kind: 'audio',
    operation: 'speech-to-text',
    providerInstanceId: miniMaxAsr.providerInstanceId,
    providerRevision: 1,
    modelId: miniMaxAsr.modelId,
    input: await uploaded.json(),
    language
  });
  return { t, accepted };
}

for (const path of ['/speech_to_text', '/speech_to_text/']) {
  test(`已导入宽松目录时仍在调用 MiniMax 之前拒绝超过 500 秒的 WAV（接口路径 ${path}）`, async context => {
    const wav = fixtureWav(125_010);
    const header = new DataView(wav.buffer);
    header.setUint32(24, 8000, true);
    header.setUint32(28, 16000, true);
    const { t, accepted } = await submitMiniMaxAsr(context, wav, null, path);
    assert.equal(accepted.status, 400);
    assert.equal(t.calls.length, 0);
  });
}

test('MiniMax 转写接口路径带末尾斜杠时按规范路径走原生协议', async context => {
  const wav = fixtureWav(200);
  const { t, accepted } = await submitMiniMaxAsr(context, wav, 'en-US', '/speech_to_text/');
  assert.equal(accepted.status, 202);
  await t.settled();
  assert.equal(t.calls.length, 1);
  const { url, init } = t.calls[0];
  assert.equal(url, miniMaxAsr.baseUrl + '/speech_to_text');
  assert.equal(new Headers(init.headers).get('language'), 'en');
  assert.equal(init.body.get('response_format'), 'json');
  assert.equal(init.body.get('model'), 'asr-1.0');
  const view = await t.view();
  assert.equal(view.status, 'received');
  assert.equal(view.result.language, 'en-US');
});

for (const [language, expectedHeader] of [
  [null, null],
  ['zh', 'zh'],
  ['en-US', 'en']
]) {
  test(`MiniMax ASR 用 WAV multipart 转写，语言选择为 ${language ?? '自动'}`, async context => {
    const wav = fixtureWav(200);
    const { t, accepted } = await submitMiniMaxAsr(context, wav, language);
    assert.equal(accepted.status, 202);
    await t.settled();
    assert.equal(t.calls.length, 1);
    const { url, init } = t.calls[0];
    assert.equal(url, miniMaxAsr.baseUrl + '/speech_to_text');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('language'), expectedHeader);
    assert.ok(headers.has('authorization'));
    assert.equal(init.body.get('language'), null);
    assert.equal(init.body.get('response_format'), 'json');
    assert.equal(init.body.get('model'), 'asr-1.0');
    const file = init.body.get('file');
    assert.equal(file.type, 'audio/wav');
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), wav);
    const view = await t.view();
    assert.equal(view.status, 'received');
    assert.equal(view.providerRequestId, 'asr_01');
    assert.equal(view.result.text, '转写文本');
    assert.equal(view.result.language, language ?? 'und');
    assert.equal(view.result.detectedLanguage, false);
  });
}

for (const [label, envelope, status, credit] of [
  ['凭据无效', { base_resp: { status_code: 2049 } }, 'rejected', 'released'],
  ['上游超时', { base_resp: { status_code: 1001 } }, 'needs_review', 'reserved'],
  ['回执未完成', { base_resp: { status_code: 0 }, data: { status: 1, audio: '00' } }, 'needs_review', 'reserved'],
  ['损坏音频', { base_resp: { status_code: 0 }, data: { status: 2, audio: 'zz' } }, 'needs_review', 'reserved'],
  [
    'WAV 音频截断',
    {
      base_resp: { status_code: 0 },
      data: { status: 2, audio: Buffer.from(miniMaxWav.subarray(0, 50000)).toString('hex') }
    },
    'needs_review',
    'reserved'
  ]
]) {
  test(`MiniMax 配音${label}时正确处理预占积分并拒绝交付`, async context => {
    const t = mediaSetup(context, () => Response.json(envelope), [miniMaxSpeech]);
    assert.equal((await t.create(speechRequest)).status, 202);
    await t.settled();
    const view = await t.view();
    assert.equal(view.status, status);
    assert.equal(view.creditState, credit);
    assert.equal((await t.result()).status, 409);
    assert.equal((await t.confirm()).status, 409);
    assert.equal(t.calls.length, 1);
  });
}

test('多模态结果保存清洗后的供应商回执 ID，并在重复查询中继续返回', async context => {
  const t = mediaSetup(context);
  const request = {
    kind: 'audio',
    operation: 'text-to-speech',
    providerInstanceId: '10000000-0000-4000-8000-000000000001',
    providerRevision: 1,
    modelId: 'fixture-tts',
    language: 'zh-CN',
    voiceId: 'alloy',
    speed: 1,
    text: 'fixture speech'
  };
  assert.equal((await t.create(request)).status, 202);
  await t.settled();
  const view = await t.view();
  assert.equal(view.status, 'received');
  assert.equal(view.providerRequestId, 'media-provider-request-01');
  const repeated = await (await t.status()).json();
  assert.equal(repeated.providerRequestId, 'media-provider-request-01');
  const sealed = new Uint8Array(await (await t.result()).arrayBuffer());
  const opened = await openRelayResult(await relayResultKey(t.task.token, t.task.id, 'decrypt'), sealed);
  assert.deepEqual(opened, fixtureWav());
  const stored =
    JSON.stringify(t.env.RELAY_TASKS.rows(t.name, 'SELECT * FROM relay_task')) +
    [...t.env.RELAY_RESULTS.objects.values()].map(object => Buffer.from(object.bytes).toString('latin1')).join();
  for (const secret of [
    'fixture-media-secret',
    'fixture-session',
    'fixture speech',
    t.task.token,
    'https://fixture-media.example.test'
  ])
    assert.ok(!stored.includes(secret), secret);
});

test('接单立即返回回执，上游在页面断开后继续，结果只以密文暂存', async context => {
  const upstream = deferred();
  const t = setup(context, () => upstream.promise);
  const accepted = await t.create();
  assert.equal(accepted.status, 202);
  assert.equal((await accepted.json()).status, 'dispatched');
  assert.equal(accepted.headers.get('cache-control'), 'no-store');
  assert.equal(t.calls.length, 1);
  assert.equal(t.calls[0].url, `${provider}/images/generations`);
  assert.equal(t.calls[0].init.redirect, 'manual');
  assert.deepEqual(t.calls[0].init.headers, {
    authorization: 'Bearer fixture-model-private',
    'content-type': 'application/json'
  });
  assert.deepEqual(JSON.parse(t.calls[0].init.body), {
    ...image,
    model: 'private-image-model',
    quality: 'low',
    output_format: 'png'
  });
  upstream.resolve(Response.json(result));
  await t.settled();
  assert.equal((await t.view()).status, 'received');
  const sealed = new Uint8Array(await (await t.result()).arrayBuffer());
  const opened = await openRelayResult(await relayResultKey(t.task.token, t.task.id, 'decrypt'), sealed);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(opened)), result);
  const stored =
    [...t.env.RELAY_RESULTS.objects.values()].map(object => Buffer.from(object.bytes).toString('latin1')).join() +
    JSON.stringify(t.env.RELAY_TASKS.rows(t.name, 'SELECT * FROM relay_task'));
  for (const secret of [
    'fixture-model-private',
    'fixture-session',
    'test forest',
    t.task.token,
    'private-fixture-image'
  ])
    assert.ok(!stored.includes(secret), secret);
});

test('同一任务重复接单只调用一次上游；同一标识改参数被拒绝', async context => {
  const t = setup(context);
  assert.equal((await t.create()).status, 202);
  const replay = await t.create();
  assert.equal(replay.status, 200);
  assert.ok(['dispatched', 'received'].includes((await replay.json()).status));
  assert.equal((await t.create({ ...image, prompt: 'another forest' })).status, 409);
  await t.settled();
  assert.equal(t.calls.length, 1);
});

test('未知任务声明放弃会封存标识，迟到接单不能再创建任务', async context => {
  const t = setup(context);
  const abandoned = await t.abandon();
  assert.equal(abandoned.status, 404);
  assert.deepEqual(await abandoned.json(), { error: 'Task not found' });
  assert.equal((await t.create()).status, 409);
  assert.equal(t.calls.length, 0);
});

test('已接单后声明放弃只返回当前状态', async context => {
  const t = setup(context);
  await t.create();
  await t.settled();
  const response = await t.abandon();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, 'received');
});

test('上游明确拒绝记为 rejected，保留状态码且不暂存结果', async context => {
  for (const code of [400, 401, 403, 404, 413, 422, 429]) {
    const t = setup(context, () => Response.json({ error: 'private' }, { status: code }));
    await t.create();
    await t.settled();
    const view = await t.view();
    assert.deepEqual([view.status, view.upstreamStatus], ['rejected', code]);
    assert.equal((await t.result()).status, 409);
    assert.equal(t.env.RELAY_RESULTS.objects.size, 0);
  }
});

test('5xx、断连和非 JSON 结果都记为待核对，不重发', async context => {
  for (const upstream of [
    () => new Response('failure', { status: 502 }),
    () => Promise.reject(new TypeError('network')),
    () => new Response('<html>', { headers: { 'content-type': 'text/html' } })
  ]) {
    const t = setup(context, upstream);
    await t.create();
    await t.settled();
    assert.equal((await t.view()).status, 'needs_review');
    assert.equal(t.calls.length, 1);
    assert.equal(t.env.RELAY_RESULTS.objects.size, 0);
  }
});

test('等待中实例被重置：看门狗按 R2 是否已有密文恢复为可取回或转为待核对', async context => {
  for (const [stored, expected] of [
    [true, 'received'],
    [false, 'needs_review']
  ]) {
    const upstream = deferred();
    const t = setup(context, () => upstream.promise);
    await t.create();
    t.env.RELAY_TASKS.reset(t.name);
    if (stored) upstream.resolve(Response.json(result));
    else upstream.reject(new Error('instance reset'));
    await t.settled();
    assert.equal((await t.view()).status, 'dispatched');
    await t.env.RELAY_TASKS.alarm(t.name);
    assert.equal((await t.view()).status, expected);
    assert.equal(t.calls.length, 1);
  }
});

test('没有令牌或令牌错误时，与任务不存在返回相同结果，任务不变', async context => {
  const t = setup(context);
  await t.create();
  await t.settled();
  for (const token of [createRelayTaskToken(), 'malformed'])
    for (const response of [
      await t.status({ token }),
      await t.result({ token }),
      await t.remove({ token }),
      await t.abandon({ token })
    ]) {
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), { error: 'Task not found' });
    }
  assert.equal((await t.view()).status, 'received');
  assert.equal(t.env.RELAY_RESULTS.objects.size, 1);
});

test('保存后删除：结果对象移除，再查询不存在，重放接单被拒绝', async context => {
  const t = setup(context);
  await t.create();
  await t.settled();
  assert.equal((await t.remove()).status, 204);
  assert.equal(t.env.RELAY_RESULTS.objects.size, 0);
  assert.equal((await t.status()).status, 404);
  assert.equal((await t.result()).status, 404);
  assert.equal((await t.remove()).status, 404);
  assert.equal((await t.create()).status, 409);
  assert.equal(t.calls.length, 1);
});

test('上游仍在等待时不删除任务', async context => {
  const upstream = deferred();
  const t = setup(context, () => upstream.promise);
  await t.create();
  assert.equal((await t.remove()).status, 409);
  upstream.resolve(Response.json(result));
  await t.settled();
  assert.equal((await t.view()).status, 'received');
});

test('无人取回的任务与结果在 24 小时后由 alarm 删除', async context => {
  const start = Date.parse('2026-11-03T00:00:00Z');
  context.mock.timers.enable({ apis: ['Date'], now: start });
  const t = setup(context);
  await t.create();
  await t.settled();
  assert.equal(t.env.RELAY_TASKS.alarmAt(t.name), start + day);
  context.mock.timers.tick(day - 1);
  await t.env.RELAY_TASKS.alarm(t.name);
  assert.equal(t.env.RELAY_TASKS.alarmAt(t.name), start + day);
  assert.equal(t.env.RELAY_RESULTS.objects.size, 1);
  context.mock.timers.tick(1);
  await t.env.RELAY_TASKS.alarm(t.name);
  assert.equal(t.env.RELAY_RESULTS.objects.size, 0);
  assert.equal(t.env.RELAY_TASKS.alarmAt(t.name), null);
  assert.deepEqual(t.env.RELAY_TASKS.rows(t.name, "SELECT name FROM sqlite_master WHERE type='table'"), []);
  assert.equal((await t.status()).status, 404);
});

test('长轮询在状态变化时立即返回，超时后返回当前状态', async context => {
  const upstream = deferred();
  const t = setup(context, () => upstream.promise);
  await t.create();
  const idle = Date.now();
  assert.equal((await (await t.status({ wait: 1 })).json()).status, 'dispatched');
  assert.ok(Date.now() - idle >= 900);
  const started = Date.now();
  const waiting = t.status({ wait: 25 });
  setTimeout(() => upstream.resolve(Response.json(result)), 50);
  assert.equal((await (await waiting).json()).status, 'received');
  assert.ok(Date.now() - started < 5000);
});

test('写操作只接受同源或桌面来源；查询只认令牌', async context => {
  const t = setup(context);
  assert.equal((await t.create(image, { origin: evil })).status, 403);
  assert.equal(t.env.RELAY_TASKS.size, 0);
  await t.create();
  await t.settled();
  assert.equal((await t.remove({ headers: { origin: evil } })).status, 403);
  assert.equal((await t.abandon({ headers: { origin: evil } })).status, 403);
  assert.equal((await t.status()).status, 200);
});

test('任务绑定缺失时在调用上游前拒绝', async context => {
  const t = setup(context);
  t.env.RELAY_RESULTS = undefined;
  assert.equal((await t.create()).status, 503);
  assert.equal(t.calls.length, 0);
});

test('MiniMax 任务改为 base64 返回，避免暂存会过期的临时 URL', async context => {
  const t = setup(context, () => Response.json({ base_resp: { status_code: 0 }, data: { image_base64: ['fixture'] } }));
  assert.equal((await t.create({ ...image, model: 'minimax' })).status, 202);
  await t.settled();
  assert.equal(t.calls[0].url, `${minimax}/image_generation`);
  assert.equal(JSON.parse(t.calls[0].init.body).response_format, 'base64');
});

test('GPT 图生图使用服务端构造的 multipart 请求', async context => {
  const t = setup(context);
  const png = Buffer.alloc(33);
  png.set([137, 80, 78, 71, 13, 10, 26, 10]);
  png.writeUInt32BE(13, 8);
  png.write('IHDR', 12);
  png.writeUInt32BE(1, 16);
  png.writeUInt32BE(1, 20);
  const image = png.toString('base64');
  assert.equal(
    (
      await t.create({
        model: 'gpt-edit',
        prompt: '修改图片',
        size: '1024x1024',
        aspectRatio: '1:1',
        quality: 'high',
        n: 1,
        referenceImage: { mimeType: 'image/png', data: image }
      })
    ).status,
    202
  );
  await t.settled();
  assert.equal(t.calls[0].url, `${provider}/images/edits`);
  assert.equal(t.calls[0].init.headers.authorization, 'Bearer fixture-model-private');
  assert.equal(t.calls[0].init.headers['content-type'], undefined);
  assert.equal(t.calls[0].init.body.get('model'), 'new-gpt-image-model');
  assert.equal(t.calls[0].init.body.get('prompt'), '修改图片');
  assert.equal(t.calls[0].init.body.get('quality'), 'high');
  assert.equal(t.calls[0].init.body.get('n'), '1');
  const file = t.calls[0].init.body.get('image');
  assert.ok(file instanceof Blob);
  assert.equal(file.type, 'image/png');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
  const rows = t.env.RELAY_TASKS.rows(t.name, 'SELECT * FROM relay_task');
  assert.equal(rows.length, 1);
  assert.ok(!JSON.stringify(rows).includes(image));
  assert.ok(!JSON.stringify(await t.view()).includes(image));
});

test('平台任务校验非法参数、未知模型与失效会话，上游零调用', async context => {
  const t = setup(context);
  for (const [data, headers, code] of [
    [{ ...image, n: 2 }, {}, 400],
    [{ ...image, prompt: 'x'.repeat(2001) }, {}, 400],
    [{ ...image, prompt: 'x'.repeat(17000) }, {}, 400],
    [{ ...image, model: 'other' }, {}, 400],
    [{ ...image, model: 'gpt-edit', quality: 'xhigh' }, {}, 400],
    [image, { authorization: 'Basic nope' }, 401],
    [image, { 'x-relay-task-token': 'malformed' }, 400]
  ])
    assert.equal((await t.create(data, headers)).status, code);
  const unknown = await worker.fetch(
    new Request(`${origin}/api/relay/tasks/not-a-task`, {
      method: 'GET',
      headers: { 'x-relay-task-token': t.task.token }
    }),
    t.env
  );
  assert.equal(unknown.status, 404);
  assert.equal(t.env.RELAY_TASKS.size, 0);
  assert.equal(t.calls.length, 0);
});

test('桌面来源的预检放行任务接口的方法与令牌头', async () => {
  const response = await worker.fetch(
    new Request(`${origin}/api/relay/tasks/${crypto.randomUUID()}`, {
      method: 'OPTIONS',
      headers: { origin: 'tauri://localhost' }
    }),
    { MEDIA_ALLOW_DESKTOP_ORIGIN: 'true' }
  );
  assert.equal(response.status, 204);
  assert.match(response.headers.get('access-control-allow-methods'), /\bPUT\b/);
  assert.match(response.headers.get('access-control-allow-headers'), /x-relay-task-token/);
});
