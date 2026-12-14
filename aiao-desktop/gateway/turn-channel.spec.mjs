import assert from 'node:assert/strict';
import { realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readHistory } from './history-reader.mjs';
import { CODING_EFFORT_LEVELS } from './operator-config.mjs';
import { modelFixture, textReply, toolReply, transcriptReply } from './test-support/model-fixture.mjs';
import { turnChannel } from './turn-channel.mjs';
import { checkTool } from './workspace-check.mjs';
import { privateWorkspace } from './workspace-path.mjs';

test('真实 SDK 的运行环境、上下文快照与工具前后的对话可按原序回放', { timeout: 20_000 }, async t => {
  const config = await modelFixture(t, transcriptReply);
  const events = [];
  const done = Promise.withResolvers();
  const channel = turnChannel(config, frame => {
    events.push(frame);
    if (frame.kind === 'question') channel.command({ ...frame, kind: 'answer', answers: { 'Which theme?': 'Dark' } });
    if (frame.kind === 'complete') done.resolve(frame);
    if (frame.kind === 'failed' || frame.kind === 'error') done.reject(new Error(JSON.stringify(events)));
  });
  try {
    channel.command({ kind: 'prompt', text: 'Ask me which theme.' });
    const complete = await done.promise;
    assert.deepEqual(
      events.map(frame => frame.kind).filter(kind => kind !== 'question'),
      ['started', 'environment', 'text', 'tool_use', 'tool_result', 'thinking', 'text', 'complete']
    );
    assert.equal(complete.text, 'I will ask which theme.The theme is dark.');
    const { environment } = events.find(frame => frame.kind === 'environment');
    assert.equal(environment.cwd, await realpath(config.cwd));
    assert.equal(environment.model, 'claude-opus-5-5');
    assert.equal(environment.permissionMode, 'default');
    assert.match(environment.version, /^2\./u);
    assert.ok(environment.tools.includes('AskUserQuestion'));
    assert.ok(complete.context.used > 0 && complete.context.limit >= complete.context.used);
    assert.equal(complete.context.model, environment.model);
    assert.notEqual(complete.context.used, complete.usage.input);
    assert.ok(complete.context.categories.some(category => category.kind === 'free'));
    assert.doesNotMatch(JSON.stringify(events), /fixture-not-a-credential|fixture-opaque|messaging_socket_path/u);
    assert.equal(config.requests.length, 2);

    const { rows } = await readHistory(config, { kind: 'messages', id: complete.sessionId, before: 'latest' });
    assert.deepEqual(rows.map(row => row.text).filter(Boolean), [
      'Ask me which theme.',
      'I will ask which theme.',
      'The theme is dark.'
    ]);
    const [beforeTool, afterTool] = rows.filter(row => row.role === 'assistant');
    assert.equal(beforeTool.text, 'I will ask which theme.');
    assert.deepEqual(
      beforeTool.tools.map(({ name, status }) => [name, status]),
      [['AskUserQuestion', 'toolDone']]
    );
    assert.deepEqual(beforeTool.order, [{ kind: 'tool', id: beforeTool.tools[0].id, at: beforeTool.text.length }]);
    assert.deepEqual(afterTool.thinking, ['Comparing the options.']);
    assert.deepEqual(afterTool.order, [{ kind: 'thinking', index: 0, at: 0 }]);
    assert.deepEqual(rows.at(-1).context, complete.context);
    assert.deepEqual(rows.at(-1).environment, environment);
  } finally {
    await channel.cancel();
  }
});

test('收到完成事件即可立即提交下个回合', { timeout: 20000 }, async t => {
  const config = await modelFixture(t, textReply);
  const results = [];
  const done = Promise.withResolvers();
  const channel = turnChannel(config, frame => {
    if (frame.kind === 'error' || frame.kind === 'failed') return done.reject(new Error(JSON.stringify(events)));
    if (frame.kind !== 'complete') return;
    results.push(frame);
    if (results.length === 1) channel.command({ kind: 'prompt', text: 'Second turn' });
    else done.resolve();
  });
  try {
    channel.command({ kind: 'prompt', text: 'First turn' });
    await done.promise;
    assert.equal(results.length, 2);
    assert.notEqual(results[0].turnId, results[1].turnId);
  } finally {
    await channel.cancel();
  }
});

test('真实 SDK 的检查许可只在当前连接和续聊中复用，下一段对话重新询问', { timeout: 20000 }, async t => {
  const config = await modelFixture(t, (body, res) => {
    if (body.messages.at(-1).content.some(block => block.type === 'tool_result')) return textReply(body, res);
    return toolReply(body, res, checkTool, { name: 'review.js' }, `toolu_${crypto.randomUUID()}`);
  });
  const root = await privateWorkspace(config.cwd);
  await writeFile(join(root, 'review.js'), 'throw Error("never execute")');
  const events = [];
  let done;
  const channel = turnChannel(config, frame => {
    events.push(frame);
    if (frame.kind === 'question')
      channel.command({
        kind: 'answer',
        turnId: frame.turnId,
        questionId: frame.questionId,
        answers: { action: 'allow', name: frame.file.name, remember: true }
      });
    if (frame.kind === 'complete') done.resolve(frame.sessionId);
    if (frame.kind === 'failed' || frame.kind === 'error') done.reject(new Error(JSON.stringify(events)));
  });
  async function submit(resume) {
    done = Promise.withResolvers();
    channel.command({ kind: 'prompt', text: 'Check this script', resume });
    return done.promise;
  }
  try {
    const session = await submit();
    await submit(session);
    await submit();
    assert.equal(events.filter(frame => frame.kind === 'question').length, 2);
    assert.deepEqual(
      events.filter(frame => frame.kind === 'tool_result').map(frame => frame.summary),
      Array(3).fill('review.js: syntax OK')
    );
  } finally {
    await channel.cancel();
  }
});

test('配对通道只读取操作者选择的工作树身份，不能由客户端指定路径', async () => {
  const events = [];
  const identity = { origin: 'https://github.com/example/notebook', branch: 'main', baseCommit: 'a'.repeat(40) };
  let reads = 0;
  const readRepository = async (...args) => {
    assert.equal(args.length, 0);
    reads++;
    if (reads === 2) throw new Error('private path');
    return identity;
  };
  const channel = turnChannel({ readRepository }, event => events.push(event));
  await channel.command({ kind: 'repository', directory: 'untrusted' });
  await channel.command({ kind: 'repository' });
  const disabled = turnChannel({}, event => events.push(event));
  await disabled.command({ kind: 'repository' });
  assert.deepEqual(events, [
    { kind: 'repository', identity },
    { kind: 'repository', error: 'unavailable' },
    { kind: 'repository', error: 'disabled' }
  ]);
});

test('失败与取消的终帧同样携带 sessionId，客户端可保留会话句柄', { timeout: 20000 }, async t => {
  const config = await modelFixture(t, (_body, res) =>
    res
      .writeHead(400, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'fixture rejection' } }))
  );
  const events = [];
  let startedSession;
  const done = Promise.withResolvers();
  const channel = turnChannel(config, frame => {
    events.push(frame);
    if (frame.kind === 'started') startedSession = frame.sessionId;
    if (frame.kind === 'failed') done.resolve(frame);
  });
  try {
    channel.command({ kind: 'prompt', text: 'Will fail' });
    const failed = await done.promise;
    assert.equal(typeof startedSession, 'string');
    assert.equal(failed.sessionId, startedSession);
    assert.equal(failed.reason, 'model_error');
  } finally {
    await channel.cancel();
  }
});

for (const outcome of ['cancelled', 'failed']) {
  test(`有转录的首次${outcome}回合可以用原会话续聊`, { timeout: 20_000 }, async t => {
    let follow = false;
    const saved = Promise.withResolvers();
    const config = await modelFixture(t, (body, res) => {
      if (follow) return textReply(body, res);
      if (outcome === 'cancelled') return saved.promise.then(() => textReply(body, res, false));
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'fixture rejection' } })
      );
    });
    let done = Promise.withResolvers();
    let interrupted = false;
    let sessionId;
    const channel = turnChannel(config, frame => {
      if (frame.kind === 'started') sessionId = frame.sessionId;
      if (frame.kind === 'text' && !follow && !interrupted) {
        interrupted = true;
        channel.command({ kind: 'cancel', turnId: frame.turnId });
      }
      if (['cancelled', 'failed', 'complete', 'error'].includes(frame.kind)) done.resolve(frame);
    });
    try {
      channel.command({ kind: 'prompt', text: 'Remember the first task context.' });
      /* CLI 约每 100ms 批量写一次转录，替身模型却即时回字：先等首轮提示写进转录，再放出回字。 */
      await t.waitFor(
        async () => assert.equal(await readHistory(config, { kind: 'has_transcript', id: sessionId }), true),
        { timeout: 5_000 }
      );
      saved.resolve();
      const first = await done.promise;
      assert.equal(first.kind, outcome);
      assert.equal(first.canResume, true);
      follow = true;
      done = Promise.withResolvers();
      channel.command({ kind: 'prompt', resume: first.sessionId, text: 'Continue the original task.' });
      const next = await done.promise;
      assert.equal(next.kind, 'complete', JSON.stringify(next));
      assert.equal(next.sessionId, first.sessionId);
      assert.match(JSON.stringify(config.requests.at(-1).messages), /Remember the first task context/u);
    } finally {
      await channel.cancel();
    }
  });
}

test('投递日志落盘失败时回合以失败终帧结束，不留下无人处理的拒绝', { timeout: 20_000 }, async t => {
  const config = await modelFixture(t, textReply);
  const lock = new DatabaseSync(join(config.cwd, '.aiao-delivery.sqlite'));
  t.after(() => lock.isOpen && lock.close());
  const frames = [];
  let done = Promise.withResolvers();
  const channel = turnChannel(config, frame => {
    frames.push(frame);
    /* 另一进程短暂持有写锁：DatabaseSync 不等待，下一次增量提交立即 SQLITE_BUSY。 */
    if (frame.kind === 'environment' && frames.length === 2) lock.exec('BEGIN IMMEDIATE');
    if (['complete', 'failed', 'cancelled', 'error'].includes(frame.kind)) done.resolve(frame);
  });
  try {
    channel.command({ kind: 'prompt', text: 'Journal is locked' });
    const failed = await done.promise;
    assert.equal(failed.kind, 'failed', JSON.stringify(frames));
    assert.equal(failed.reason, 'driver_error');
    lock.exec('ROLLBACK');
    done = Promise.withResolvers();
    channel.command({ kind: 'prompt', text: 'Journal is free again' });
    assert.equal((await done.promise).kind, 'complete', JSON.stringify(frames));
  } finally {
    await channel.cancel();
  }
});

test('settings 帧只接受白名单内的模型与强度，逐字段回显快照', async t => {
  const config = await modelFixture(t, textReply);
  const events = [];
  const channel = turnChannel({ ...config, models: ['claude-opus-5-5'], efforts: ['high', 'max'] }, frame =>
    events.push(frame)
  );
  t.after(() => channel.cancel());
  await channel.command({ kind: 'settings', refreshModels: true });
  events.length = 0;
  channel.command({ kind: 'settings', model: 'claude-opus-5-5' });
  channel.command({ kind: 'settings', effort: 'max' });
  channel.command({ kind: 'settings', model: 'claude-sonnet-5-5', effort: 'low' });
  channel.command({ kind: 'settings', model: 'not-a-model', effort: 'bogus' });
  channel.command({ kind: 'settings', model: null, effort: null });
  assert.deepEqual(events, [
    {
      kind: 'settings_changed',
      modelCatalog: 'ready',
      models: ['claude-opus-5-5'],
      efforts: ['high', 'max'],
      model: 'claude-opus-5-5',
      effort: null
    },
    {
      kind: 'settings_changed',
      modelCatalog: 'ready',
      models: ['claude-opus-5-5'],
      efforts: ['high', 'max'],
      model: 'claude-opus-5-5',
      effort: 'max'
    },
    {
      kind: 'settings_changed',
      modelCatalog: 'ready',
      models: ['claude-opus-5-5'],
      efforts: ['high', 'max'],
      model: 'claude-opus-5-5',
      effort: 'max'
    },
    {
      kind: 'settings_changed',
      modelCatalog: 'ready',
      models: ['claude-opus-5-5'],
      efforts: ['high', 'max'],
      model: 'claude-opus-5-5',
      effort: 'max'
    },
    {
      kind: 'settings_changed',
      modelCatalog: 'ready',
      models: ['claude-opus-5-5'],
      efforts: ['high', 'max'],
      model: 'claude-opus-5-5',
      effort: null
    }
  ]);
  assert.deepEqual(channel.settings(), {
    modelCatalog: 'ready',
    models: ['claude-opus-5-5'],
    efforts: ['high', 'max'],
    model: 'claude-opus-5-5',
    effort: null
  });
});

test('未指定白名单时等待读取模型目录，保留网关默认和五档强度', () => {
  const channel = turnChannel({}, () => undefined);
  assert.deepEqual(channel.settings(), {
    models: [],
    efforts: CODING_EFFORT_LEVELS,
    model: null,
    effort: null,
    modelCatalog: 'idle'
  });
});

test('手动配置的模型与强度进入下一次 SDK 请求', { timeout: 20000 }, async t => {
  const config = await modelFixture(t, textReply);
  const done = Promise.withResolvers();
  const channel = turnChannel({ ...config, models: ['claude-opus-5-5'] }, frame => {
    if (frame.kind === 'complete') return done.resolve();
    if (frame.kind === 'failed' || frame.kind === 'error') done.reject(new Error(JSON.stringify(frame)));
  });
  try {
    await channel.command({ kind: 'settings', refreshModels: true });
    channel.command({ kind: 'settings', model: 'claude-opus-5-5', effort: 'max' });
    channel.command({ kind: 'prompt', text: 'Reply with the fixture text.' });
    await done.promise;
    assert.equal(config.requests[0].model, 'claude-opus-5-5');
    assert.equal(config.requests[0].output_config?.effort, 'max');
  } finally {
    await channel.cancel();
  }
});

test('读取供应商的分页模型列表，切换模型后续聊用新模型和受支持的强度', { timeout: 20000 }, async t => {
  const catalogRequests = [];
  const config = await modelFixture(t, textReply, {
    prefix: '/anthropic',
    listModels(req, res, params) {
      catalogRequests.push({ key: req.headers['x-api-key'], after: params.get('after_id') });
      const next = params.has('after_id');
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify(
          next ?
            {
              data: [
                { id: 'claude-sonnet-5-5', capabilities: { effort: { low: { supported: true } } } },
                { id: 'claude-opus-5-5' },
                { id: '../invalid' }
              ],
              has_more: false
            }
          : {
              data: [{ id: 'claude-opus-5-5' }],
              has_more: true,
              last_id: 'claude-opus-5-5'
            }
        )
      );
    }
  });
  let complete = Promise.withResolvers();
  const events = [];
  const channel = turnChannel({ ...config, efforts: ['low', 'max'] }, frame => {
    events.push(frame);
    if (frame.kind === 'complete') complete.resolve(frame);
    if (frame.kind === 'failed' || frame.kind === 'error') complete.reject(new Error(JSON.stringify(frame)));
  });
  t.after(() => channel.cancel());

  assert.equal(channel.settings().modelCatalog, 'idle');
  await channel.command({ kind: 'settings', refreshModels: true });
  assert.deepEqual(catalogRequests, [
    { key: config.env.ANTHROPIC_API_KEY, after: null },
    { key: config.env.ANTHROPIC_API_KEY, after: 'claude-opus-5-5' }
  ]);
  assert.deepEqual(
    events.map(event => event.modelCatalog),
    ['loading', 'ready']
  );
  assert.deepEqual(channel.settings().models, ['claude-opus-5-5', 'claude-sonnet-5-5']);
  assert.equal(config.requests.length, 0);

  channel.command({ kind: 'settings', model: 'claude-opus-5-5', effort: 'max' });
  channel.command({ kind: 'prompt', text: 'First turn' });
  const { sessionId } = await complete.promise;
  complete = Promise.withResolvers();
  channel.command({ kind: 'settings', model: 'claude-sonnet-5-5', effort: 'max' });
  assert.deepEqual(channel.settings().efforts, ['low']);
  assert.equal(channel.settings().effort, null);
  channel.command({ kind: 'settings', effort: 'low' });
  channel.command({ kind: 'prompt', text: 'Second turn', resume: sessionId });
  assert.equal((await complete.promise).sessionId, sessionId);
  assert.deepEqual(
    config.requests.map(({ model, output_config }) => [model, output_config?.effort]),
    [
      ['claude-opus-5-5', 'max'],
      ['claude-sonnet-5-5', 'low']
    ]
  );
});

test('读取目录失败可重试，刷新时撤下已下架的模型和不再支持的强度', async t => {
  let mode = 'unavailable';
  let calls = 0;
  const config = await modelFixture(t, textReply, {
    listModels(req, res) {
      calls++;
      assert.equal(req.headers.authorization, 'Bearer fixture-not-a-credential');
      if (mode === 'unavailable') return res.writeHead(401).end('private error');
      const data =
        mode === 'retired' ? [] : [{ id: 'claude-opus-5-5', capabilities: { effort: { supported: false } } }];
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }));
    }
  });
  const events = [];
  const channel = turnChannel(
    {
      ...config,
      env: {
        ...config.env,
        ANTHROPIC_API_KEY: undefined,
        ANTHROPIC_AUTH_TOKEN: config.env.ANTHROPIC_API_KEY
      }
    },
    frame => events.push(frame)
  );
  t.after(() => channel.cancel());
  const refresh = { kind: 'settings', refreshModels: true };
  await Promise.all([channel.command(refresh), channel.command(refresh)]);
  assert.equal(calls, 1);
  assert.deepEqual(channel.settings().models, []);
  assert.equal(channel.settings().modelCatalog, 'unavailable');
  assert.ok(!JSON.stringify(events).includes('private error'));
  channel.command({ kind: 'prompt', text: 'No discovered model' });
  assert.deepEqual(events.at(-1), { kind: 'error', reason: 'model_unavailable' });
  assert.equal(config.requests.length, 0);

  mode = 'available';
  await channel.command(refresh);
  channel.command({ kind: 'settings', model: 'claude-opus-5-5', effort: 'max' });
  assert.deepEqual(channel.settings().efforts, []);
  assert.equal(channel.settings().effort, null);
  mode = 'retired';
  await channel.command(refresh);
  assert.equal(channel.settings().model, null);
  assert.equal(channel.settings().modelCatalog, 'ready');
});

test('目录首项与切换后的模型 ID 原样进入请求', { timeout: 20000 }, async t => {
  const models = ['MiniMax-M3.1-Flash', 'deepseek-v4-pro'];
  const config = await modelFixture(t, textReply, {
    listModels(_request, response) {
      const data = models.map(id => ({ id, display_name: 'Different display name' }));
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }));
    }
  });
  let completed = Promise.withResolvers();
  const channel = turnChannel(config, frame => {
    if (frame.kind === 'complete') completed.resolve(frame.sessionId);
    if (frame.kind === 'failed' || frame.kind === 'error') completed.reject(new Error(JSON.stringify(frame)));
  });
  t.after(() => channel.cancel());
  await channel.command({ kind: 'settings', refreshModels: true });
  assert.deepEqual(channel.settings().models, models);
  assert.equal(channel.settings().model, models[0]);
  channel.command({ kind: 'prompt', text: 'Use the first model from the directory' });
  const resume = await completed.promise;
  completed = Promise.withResolvers();
  channel.command({ kind: 'settings', model: models[1], effort: 'low' });
  channel.command({ kind: 'prompt', text: 'Use the selected model', resume });
  assert.equal(await completed.promise, resume);
  assert.deepEqual(
    config.requests.map(request => request.model),
    models
  );
});

test('显式白名单只过滤接口目录，未在接口中发布的模型不出现', async t => {
  const config = await modelFixture(t, textReply, {
    listModels(_request, response) {
      const data = [{ id: 'kimi-k3' }, { id: 'deepseek-v4-pro' }];
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }));
    }
  });
  const channel = turnChannel({ ...config, models: ['claude-opus-5-5', 'deepseek-v4-pro'] }, () => undefined);
  t.after(() => channel.cancel());
  assert.deepEqual(channel.settings().models, []);
  await channel.command({ kind: 'settings', refreshModels: true });
  assert.deepEqual(channel.settings().models, ['deepseek-v4-pro']);
  assert.equal(channel.settings().model, 'deepseek-v4-pro');
});
