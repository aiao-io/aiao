// ADESK-US-010 AC#8：安装版引擎矩阵自检的页面探针。
// 只在宿主以 AIAO_DESKTOP_ENGINE_CHECK_REPORT 启动时由 engine_check.rs 注入 main 窗口。逐项记录
// 引擎能力，最后经 desktop_engine_check_report 交回宿主。探针 id 与 engine-check-probes.json 一一对应；
// 不读取、不记录剪贴板内容，写入的 OPFS、IndexedDB 与 localStorage 条目在探测后删除。
(() => {
  'use strict';
  if (window.__aiaoEngineCheck) return;
  window.__aiaoEngineCheck = true;

  const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
  const nonce = Math.random().toString(36).slice(2, 10);
  const startedAt = new Date().toISOString();
  const downloadName = `aiao-engine-check-${nonce}.txt`;
  const results = [];
  let activation = 'none';

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const describe = error =>
    error && typeof error === 'object' ?
      { name: String(error.name || 'Error'), message: String(error.message || '').slice(0, 300) }
    : { name: typeof error, message: String(error).slice(0, 300) };
  const bytesOf = base64 => Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  const PNG = bytesOf(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  );

  /** 0.1 秒、8 kHz、8 位单声道的正弦 WAV，供媒体与 Web Audio 探针解码。 */
  function wav() {
    const samples = 800;
    const view = new DataView(new ArrayBuffer(44 + samples));
    const text = (offset, value) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
    text(0, 'RIFF');
    view.setUint32(4, 36 + samples, true);
    text(8, 'WAVE');
    text(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 8000, true);
    view.setUint32(28, 8000, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    text(36, 'data');
    view.setUint32(40, samples, true);
    for (let i = 0; i < samples; i++) view.setUint8(44 + i, 128 + Math.round(40 * Math.sin(i / 4)));
    return new Uint8Array(view.buffer);
  }

  /**
   * 每项开始前交一次进度：页面卡住时，看门狗的超时报告能指出卡在哪一项。
   * `guard` 标出可能把页面主线程整个卡住的一项（WebKit 的系统粘贴确认）：到时没有新进度，宿主替页面收尾。
   */
  const checkpoint = (running, guard) =>
    invoke('desktop_engine_check_report', {
      report: { status: 'running', running, download: { name: downloadName }, probes: results, ...guard }
    }).catch(() => undefined);

  async function probe(id, run, timeoutMs = 6000, guard = undefined) {
    await checkpoint(id, guard);
    const started = performance.now();
    let timer;
    try {
      const outcome = await Promise.race([
        Promise.resolve().then(run),
        new Promise(resolve => {
          timer = setTimeout(() => resolve({ status: 'timeout', detail: { afterMs: timeoutMs } }), timeoutMs);
        })
      ]);
      results.push({
        id,
        status: outcome.status,
        detail: outcome.detail ?? null,
        ms: Math.round(performance.now() - started)
      });
    } catch (error) {
      results.push({ id, status: 'error', detail: describe(error), ms: Math.round(performance.now() - started) });
    } finally {
      clearTimeout(timer);
    }
  }

  function loadImage(src) {
    return new Promise(resolve => {
      const image = new Image();
      image.onload = () => resolve({ status: 'supported', detail: { width: image.naturalWidth } });
      image.onerror = () => resolve({ status: 'unsupported', detail: { event: 'error' } });
      image.src = src;
    });
  }

  /** 从 blob: 地址起一个 Worker，返回它的第一条消息或失败方式。 */
  function runWorker(source, timeoutMs = 5000) {
    return new Promise(resolve => {
      let worker;
      let url;
      let timer;
      const done = value => {
        clearTimeout(timer);
        worker?.terminate();
        if (url) URL.revokeObjectURL(url);
        resolve(value);
      };
      timer = setTimeout(() => done({ kind: 'timeout', afterMs: timeoutMs }), timeoutMs);
      try {
        url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
        worker = new Worker(url);
        worker.onmessage = event => done({ kind: 'message', data: event.data });
        worker.onerror = event => {
          event.preventDefault();
          done({ kind: 'error', message: String(event.message || 'error') });
        };
      } catch (error) {
        done({ kind: 'throw', error: describe(error) });
      }
    });
  }

  const target = document.createElement('button');
  target.type = 'button';
  target.textContent = 'Aiao Desktop engine check: click to continue';
  target.setAttribute('data-aiao-engine-check', '');
  Object.assign(target.style, {
    position: 'fixed',
    left: '16px',
    top: '16px',
    width: '320px',
    height: '64px',
    zIndex: '2147483647',
    font: '14px -apple-system, "Segoe UI", system-ui, sans-serif',
    color: '#fff',
    background: '#0a84ff',
    border: '0',
    borderRadius: '10px'
  });

  /**
   * 需要用户激活的探针：handler 在点击事件里同步调用，拿到的是这一次点击带来的激活。
   * native 由宿主合成系统鼠标事件；manual 等人点击；none 记为 not-run。
   */
  function gesture(id, handler, pending = undefined) {
    const wait = activation === 'manual' ? 120000 : 5000;
    const guard = pending && { mayBlockMs: wait + 20000, pending };
    return probe(
      id,
      () =>
        new Promise(resolve => {
          if (activation === 'none') {
            resolve({ status: 'not-run', detail: { activation } });
            return;
          }
          let timer;
          const onClick = event => {
            clearTimeout(timer);
            let outcome;
            try {
              outcome = handler(target);
            } catch (error) {
              outcome = { status: 'error', detail: describe(error) };
            }
            Promise.resolve(outcome).then(value =>
              resolve({ status: value.status, detail: { activation, trusted: event.isTrusted, ...value.detail } })
            );
          };
          target.addEventListener('click', onClick, { once: true });
          document.body.append(target);
          timer = setTimeout(() => {
            target.removeEventListener('click', onClick);
            resolve({ status: 'not-run', detail: { activation, note: 'no click arrived' } });
          }, wait);
          const rect = target.getBoundingClientRect();
          invoke('desktop_engine_check_activate', {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2
          }).catch(error => {
            clearTimeout(timer);
            target.removeEventListener('click', onClick);
            resolve({ status: 'not-run', detail: { activation, error: describe(error) } });
          });
        }),
      wait + 5000,
      guard
    );
  }

  async function runProbes() {
    activation = await invoke('desktop_engine_check_activate', { x: null, y: null });
    const media = query => matchMedia(query).matches;

    await probe('env.page', () => ({
      status: 'info',
      detail: {
        origin: location.origin,
        protocol: location.protocol,
        isSecureContext: globalThis.isSecureContext === true,
        crossOriginIsolated: globalThis.crossOriginIsolated === true,
        userAgent: navigator.userAgent,
        brands: navigator.userAgentData ? navigator.userAgentData.brands.map(b => `${b.brand}/${b.version}`) : null,
        platform: navigator.platform,
        language: navigator.language,
        languages: [...(navigator.languages || [])],
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        devicePixelRatio,
        screen: { width: screen.width, height: screen.height },
        viewport: { width: innerWidth, height: innerHeight },
        colorScheme: media('(prefers-color-scheme: dark)') ? 'dark' : 'light',
        reducedMotion: media('(prefers-reduced-motion: reduce)'),
        pointerFine: media('(pointer: fine)'),
        hover: media('(hover: hover)'),
        visibility: document.visibilityState,
        focused: document.hasFocus(),
        onLine: navigator.onLine,
        hardwareConcurrency: navigator.hardwareConcurrency ?? null
      }
    }));

    await probe('clipboard.permission', async () => {
      if (!navigator.permissions?.query) return { status: 'unsupported', detail: { api: false } };
      try {
        return {
          status: 'info',
          detail: { state: (await navigator.permissions.query({ name: 'clipboard-read' })).state }
        };
      } catch (error) {
        return { status: 'unsupported', detail: { rejected: describe(error) } };
      }
    });

    await probe('blob.image', async () => {
      const url = URL.createObjectURL(new Blob([PNG], { type: 'image/png' }));
      try {
        return await loadImage(url);
      } finally {
        URL.revokeObjectURL(url);
      }
    });

    await probe('blob.fetch', async () => {
      const url = URL.createObjectURL(new Blob([PNG], { type: 'image/png' }));
      try {
        const response = await fetch(url);
        const length = (await response.arrayBuffer()).byteLength;
        return {
          status: length === PNG.length ? 'supported' : 'unsupported',
          detail: { status: response.status, bytes: length }
        };
      } catch (error) {
        return { status: 'unsupported', detail: { rejected: describe(error) } };
      } finally {
        URL.revokeObjectURL(url);
      }
    });

    const worker = await runWorker(
      'postMessage({ sharedArrayBuffer: typeof SharedArrayBuffer, isolated: self.crossOriginIsolated === true })'
    );
    await probe('blob.worker', () => ({
      status: worker.kind === 'message' ? 'supported' : 'unsupported',
      detail: worker
    }));

    await probe(
      'blob.media',
      () =>
        new Promise(resolve => {
          const url = URL.createObjectURL(new Blob([wav()], { type: 'audio/wav' }));
          const audio = new Audio();
          const done = value => {
            audio.removeAttribute('src');
            audio.load();
            URL.revokeObjectURL(url);
            resolve(value);
          };
          audio.preload = 'auto';
          audio.onloadedmetadata = () => done({ status: 'supported', detail: { duration: audio.duration } });
          audio.onerror = () => done({ status: 'unsupported', detail: { code: audio.error?.code ?? null } });
          audio.src = url;
        })
    );

    await probe('data.image', () => loadImage(`data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`));

    await probe('iframe.credentialless.feature', () => {
      const frame = document.createElement('iframe');
      const property = 'credentialless' in HTMLIFrameElement.prototype;
      frame.setAttribute('credentialless', '');
      return {
        status: property ? 'supported' : 'unsupported',
        detail: { property, reflected: frame.credentialless === true }
      };
    });

    await probe(
      'iframe.credentialless.load',
      () =>
        new Promise(resolve => {
          const url = 'https://example.com/';
          const frame = document.createElement('iframe');
          const started = performance.now();
          const violations = [];
          const onViolation = event =>
            violations.push({ directive: event.violatedDirective, blocked: event.blockedURI });
          let timer;
          const finish = observed => {
            clearTimeout(timer);
            document.removeEventListener('securitypolicyviolation', onViolation);
            frame.remove();
            resolve({
              status: 'info',
              detail: {
                url,
                onLine: navigator.onLine,
                afterMs: Math.round(performance.now() - started),
                violations,
                ...observed
              }
            });
          };
          document.addEventListener('securitypolicyviolation', onViolation);
          frame.setAttribute('credentialless', '');
          frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups');
          frame.referrerPolicy = 'no-referrer';
          Object.assign(frame.style, {
            position: 'fixed',
            right: '0',
            bottom: '0',
            width: '320px',
            height: '200px',
            opacity: '0.01'
          });
          frame.onload = () => finish({ loadEvent: true });
          timer = setTimeout(() => finish({ loadEvent: false }), 9000);
          frame.src = url;
          document.body.append(frame);
        }),
      10000
    );

    await probe('isolation.sharedArrayBuffer', () => {
      const isolated = globalThis.crossOriginIsolated === true;
      const constructor = typeof SharedArrayBuffer === 'function';
      let created = false;
      try {
        created = constructor && new SharedArrayBuffer(8).byteLength === 8;
      } catch {
        created = false;
      }
      return {
        status: isolated && created ? 'supported' : 'unsupported',
        detail: {
          crossOriginIsolated: isolated,
          constructor,
          created,
          atomicsWait: typeof globalThis.Atomics?.wait === 'function'
        }
      };
    });

    await probe(
      'download.anchor',
      async () => {
        const url = URL.createObjectURL(new Blob([`Aiao Desktop engine check ${nonce}\n`], { type: 'text/plain' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = downloadName;
        document.body.append(link);
        link.click();
        link.remove();
        await sleep(3000);
        URL.revokeObjectURL(url);
        return { status: 'info', detail: { name: downloadName, observedBy: 'host' } };
      },
      8000
    );

    await probe('csp.eval.main', () => {
      try {
        return { status: 'supported', detail: { evaluated: new Function('return 7')() === 7 } };
      } catch (error) {
        return { status: 'unsupported', detail: { blocked: describe(error) } };
      }
    });

    await probe('csp.eval.worker', async () => {
      if (worker.kind !== 'message')
        return { status: 'not-run', detail: { reason: 'blob worker unavailable', worker } };
      const result = await runWorker(
        "let r; try { r = new Function('return 7')() === 7 ? 'allowed' : 'odd'; } catch (e) { r = 'blocked:' + e.name; } postMessage(r);"
      );
      const allowed = result.kind === 'message' && result.data === 'allowed';
      return { status: allowed ? 'supported' : 'unsupported', detail: result };
    });

    await probe('wasm.instantiate', async () => {
      try {
        const { instance } = await WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
        return { status: 'supported', detail: { exports: Object.keys(instance.exports).length } };
      } catch (error) {
        return { status: 'unsupported', detail: { rejected: describe(error) } };
      }
    });

    await probe('serviceWorker.api', () => ({
      status: 'serviceWorker' in navigator ? 'supported' : 'unsupported',
      detail: { api: 'serviceWorker' in navigator, controlled: Boolean(navigator.serviceWorker?.controller) }
    }));

    await probe('storage.opfs.writable', async () => {
      if (!navigator.storage?.getDirectory) return { status: 'unsupported', detail: { api: false } };
      const root = await navigator.storage.getDirectory();
      const name = `aiao-engine-check-${nonce}.txt`;
      const handle = await root.getFileHandle(name, { create: true });
      try {
        if (typeof handle.createWritable !== 'function')
          return { status: 'partial', detail: { getDirectory: true, createWritable: false } };
        const writable = await handle.createWritable();
        await writable.write('engine');
        await writable.close();
        const readBack = (await (await handle.getFile()).text()) === 'engine';
        return {
          status: readBack ? 'supported' : 'unsupported',
          detail: { getDirectory: true, createWritable: true, readBack }
        };
      } finally {
        await root.removeEntry(name).catch(() => undefined);
      }
    });

    await probe('storage.opfs.syncAccess', async () => {
      if (worker.kind !== 'message')
        return { status: 'not-run', detail: { reason: 'blob worker unavailable', worker } };
      const name = JSON.stringify(`aiao-engine-check-sync-${nonce}`);
      const result = await runWorker(`(async () => {
        try {
          const root = await navigator.storage.getDirectory();
          const handle = await root.getFileHandle(${name}, { create: true });
          const access = await handle.createSyncAccessHandle();
          access.write(new Uint8Array([1, 2, 3]), { at: 0 });
          access.flush();
          const size = access.getSize();
          access.close();
          await root.removeEntry(${name});
          postMessage({ ok: size === 3, size });
        } catch (e) {
          postMessage({ ok: false, error: e.name + ': ' + e.message });
        }
      })();`);
      return { status: result.kind === 'message' && result.data.ok ? 'supported' : 'unsupported', detail: result };
    });

    await probe(
      'storage.indexedDB',
      () =>
        new Promise(resolve => {
          const name = `aiao-engine-check-${nonce}`;
          const request = indexedDB.open(name, 1);
          const close = (db, value) => {
            db.close();
            indexedDB.deleteDatabase(name);
            resolve(value);
          };
          request.onupgradeneeded = () => request.result.createObjectStore('s');
          request.onerror = () => resolve({ status: 'unsupported', detail: { error: describe(request.error) } });
          request.onsuccess = () => {
            const db = request.result;
            const write = db.transaction('s', 'readwrite');
            write.objectStore('s').put('v', 'k');
            write.onerror = () => close(db, { status: 'unsupported', detail: { error: describe(write.error) } });
            write.oncomplete = () => {
              const read = db.transaction('s').objectStore('s').get('k');
              read.onsuccess = () =>
                close(db, {
                  status: read.result === 'v' ? 'supported' : 'unsupported',
                  detail: { readBack: read.result === 'v' }
                });
              read.onerror = () => close(db, { status: 'unsupported', detail: { error: describe(read.error) } });
            };
          };
        })
    );

    await probe('storage.localStorage', () => {
      const key = `aiao-engine-check-${nonce}`;
      localStorage.setItem(key, 'v');
      const readBack = localStorage.getItem(key) === 'v';
      localStorage.removeItem(key);
      return { status: readBack ? 'supported' : 'unsupported', detail: { readBack } };
    });

    await probe('storage.webLocks', async () => {
      if (!navigator.locks?.request) return { status: 'unsupported', detail: { api: false } };
      const granted = await navigator.locks.request(`aiao-engine-check-${nonce}`, lock => lock?.name ?? null);
      return { status: granted ? 'supported' : 'unsupported', detail: { granted: Boolean(granted) } };
    });

    await probe(
      'storage.broadcastChannel',
      () =>
        new Promise(resolve => {
          if (typeof BroadcastChannel !== 'function') {
            resolve({ status: 'unsupported', detail: { api: false } });
            return;
          }
          const name = `aiao-engine-check-${nonce}`;
          const [sender, receiver] = [new BroadcastChannel(name), new BroadcastChannel(name)];
          const done = value => {
            sender.close();
            receiver.close();
            resolve(value);
          };
          receiver.onmessage = event =>
            done({ status: event.data === 'ping' ? 'supported' : 'unsupported', detail: { received: true } });
          setTimeout(() => done({ status: 'unsupported', detail: { received: false } }), 2000);
          sender.postMessage('ping');
        })
    );

    await probe('storage.estimate', async () => {
      if (!navigator.storage?.estimate) return { status: 'unsupported', detail: { api: false } };
      const { quota, usage } = await navigator.storage.estimate();
      const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : null;
      const mib = value => (typeof value === 'number' ? Math.round(value / 1048576) : null);
      return { status: 'supported', detail: { quotaMiB: mib(quota), usageMiB: mib(usage), persisted } };
    });

    await probe('fileSystem.directoryPicker', () => {
      const directory = typeof window.showDirectoryPicker === 'function';
      return {
        status: directory ? 'supported' : 'unsupported',
        detail: {
          showDirectoryPicker: directory,
          showOpenFilePicker: typeof window.showOpenFilePicker === 'function',
          showSaveFilePicker: typeof window.showSaveFilePicker === 'function'
        }
      };
    });

    await probe('media.audioContext', async () => {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return { status: 'unsupported', detail: { api: false } };
      const context = new Context();
      try {
        const buffer = await context.decodeAudioData(wav().buffer);
        return {
          status: 'supported',
          detail: { state: context.state, sampleRate: buffer.sampleRate, duration: buffer.duration }
        };
      } finally {
        await context.close();
      }
    });

    await probe('media.canPlayType', () => {
      const element = document.createElement('video');
      const types = [
        'video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
        'video/mp4; codecs="hvc1.1.6.L93.B0"',
        'video/webm; codecs="vp9, opus"',
        'video/webm; codecs="av01.0.05M.08"',
        'audio/mpeg',
        'audio/mp4; codecs="mp4a.40.2"',
        'audio/wav',
        'audio/flac',
        'audio/ogg; codecs="opus"',
        'audio/webm; codecs="opus"'
      ];
      return {
        status: 'info',
        detail: Object.fromEntries(types.map(type => [type, element.canPlayType(type) || 'no']))
      };
    });

    await probe('media.recorder', () => {
      if (typeof MediaRecorder !== 'function') return { status: 'unsupported', detail: { api: false } };
      const formats = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
      const supported = Object.fromEntries(formats.map(type => [type, MediaRecorder.isTypeSupported(type)]));
      return { status: Object.values(supported).some(Boolean) ? 'supported' : 'unsupported', detail: supported };
    });

    await probe('media.getUserMedia', () => ({
      status: typeof navigator.mediaDevices?.getUserMedia === 'function' ? 'supported' : 'unsupported',
      detail: { api: typeof navigator.mediaDevices?.getUserMedia === 'function', requested: false }
    }));

    await probe('graphics.webgl2', () => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return { status: 'unsupported', detail: { context: false } };
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      const detail = {
        version: gl.getParameter(gl.VERSION),
        shadingLanguage: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
        renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
      };
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return { status: 'supported', detail };
    });

    await probe('graphics.webgpu', async () => {
      if (!navigator.gpu) return { status: 'unsupported', detail: { api: false } };
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return { status: 'unsupported', detail: { api: true, adapter: false } };
      return {
        status: 'supported',
        detail: {
          vendor: adapter.info?.vendor ?? null,
          architecture: adapter.info?.architecture ?? null,
          features: adapter.features.size
        }
      };
    });

    await probe('graphics.offscreenCanvas', async () => {
      const offscreen = typeof OffscreenCanvas === 'function' && Boolean(new OffscreenCanvas(1, 1).getContext('2d'));
      let bitmap = false;
      if (typeof createImageBitmap === 'function') {
        const image = await createImageBitmap(new Blob([PNG], { type: 'image/png' }));
        bitmap = image.width === 1;
        image.close();
      }
      return {
        status: offscreen && bitmap ? 'supported' : 'partial',
        detail: { offscreenCanvas2d: offscreen, createImageBitmap: bitmap }
      };
    });

    await probe('fullscreen.api', () => {
      const detail = {
        fullscreenEnabled: document.fullscreenEnabled ?? null,
        webkitFullscreenEnabled: document.webkitFullscreenEnabled ?? null,
        requestFullscreen: typeof Element.prototype.requestFullscreen === 'function',
        webkitRequestFullscreen: typeof Element.prototype.webkitRequestFullscreen === 'function'
      };
      return {
        status: detail.fullscreenEnabled || detail.webkitFullscreenEnabled ? 'supported' : 'unsupported',
        detail
      };
    });

    await probe('crypto.subtle', async () => {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('abc')));
      const hex = [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
      const matches = hex === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
      return { status: matches ? 'supported' : 'unsupported', detail: { sha256: matches } };
    });

    await probe('crypto.randomUUID', () => {
      const valid = typeof crypto.randomUUID === 'function' && /^[0-9a-f-]{36}$/.test(crypto.randomUUID());
      return { status: valid ? 'supported' : 'unsupported', detail: { valid } };
    });

    await probe('dom.inert', () => ({
      status: 'inert' in HTMLElement.prototype ? 'supported' : 'unsupported',
      detail: { inert: 'inert' in HTMLElement.prototype }
    }));

    await probe('dom.observers', () => {
      const detail = {
        resize: typeof ResizeObserver === 'function',
        intersection: typeof IntersectionObserver === 'function'
      };
      return { status: detail.resize && detail.intersection ? 'supported' : 'partial', detail };
    });

    await probe('dom.idleAndClone', () => {
      const detail = {
        requestIdleCallback: typeof window.requestIdleCallback === 'function',
        structuredClone: typeof structuredClone === 'function' && structuredClone({ a: [1] }).a[0] === 1
      };
      return { status: detail.requestIdleCallback && detail.structuredClone ? 'supported' : 'partial', detail };
    });

    await probe('stream.compression', async () => {
      if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function')
        return { status: 'unsupported', detail: { api: false } };
      const roundTrip = async format => {
        const packed = new Blob(['engine']).stream().pipeThrough(new CompressionStream(format));
        return (await new Response(packed.pipeThrough(new DecompressionStream(format))).text()) === 'engine';
      };
      const detail = { gzip: await roundTrip('gzip'), deflateRaw: await roundTrip('deflate-raw').catch(() => false) };
      return { status: detail.gzip && detail.deflateRaw ? 'supported' : 'partial', detail };
    });

    await probe('css.features', () => {
      const checks = {
        backdropFilter: 'backdrop-filter: blur(1px)',
        webkitBackdropFilter: '-webkit-backdrop-filter: blur(1px)',
        has: 'selector(:has(a))',
        containerQueries: 'container-type: inline-size',
        colorMix: 'color: color-mix(in srgb, red, blue)',
        lightDark: 'color: light-dark(white, black)',
        dynamicViewport: 'height: 1dvh',
        aspectRatio: 'aspect-ratio: 1',
        accentColor: 'accent-color: red',
        overscrollBehavior: 'overscroll-behavior: contain',
        scrollbarGutter: 'scrollbar-gutter: stable',
        textWrapBalance: 'text-wrap: balance'
      };
      const detail = Object.fromEntries(Object.entries(checks).map(([key, rule]) => [key, CSS.supports(rule)]));
      const backdrop = detail.backdropFilter || detail.webkitBackdropFilter;
      const others = Object.entries(detail).filter(([key]) => !/backdropfilter/i.test(key));
      return { status: backdrop && others.every(([, value]) => value) ? 'supported' : 'partial', detail };
    });

    await gesture('pointerLock.activation', element => {
      if (typeof element.requestPointerLock !== 'function') return { status: 'unsupported', detail: { api: false } };
      return new Promise(resolve => {
        let timer;
        const finish = (status, detail) => {
          clearTimeout(timer);
          document.removeEventListener('pointerlockchange', onChange);
          document.removeEventListener('pointerlockerror', onError);
          if (document.pointerLockElement) document.exitPointerLock();
          resolve({ status, detail });
        };
        const onChange = () =>
          finish(document.pointerLockElement === element ? 'supported' : 'unsupported', {
            event: 'pointerlockchange',
            locked: document.pointerLockElement === element
          });
        const onError = () => finish('unsupported', { event: 'pointerlockerror' });
        document.addEventListener('pointerlockchange', onChange);
        document.addEventListener('pointerlockerror', onError);
        timer = setTimeout(() => finish('unsupported', { event: 'none', afterMs: 2000 }), 2000);
        try {
          const request = element.requestPointerLock();
          request?.catch?.(error => finish('unsupported', { rejected: describe(error) }));
        } catch (error) {
          finish('unsupported', { threw: describe(error) });
        }
      });
    });

    await gesture('window.open.activation', () => {
      const opened = window.open('about:blank', '_blank', 'popup,width=360,height=240');
      const detail = { returned: opened ? 'window' : 'null' };
      if (opened) {
        try {
          opened.close();
          detail.closed = true;
        } catch (error) {
          detail.closeError = describe(error);
        }
      }
      return { status: opened ? 'supported' : 'unsupported', detail };
    });

    // 两项剪贴板读取放在最后：WebKit 会弹系统「粘贴」确认，可能把整个页面卡住，到时由宿主按 guard 收尾。
    await gesture(
      'clipboard.read.activation',
      () => {
        if (!navigator.clipboard?.readText) return { status: 'unsupported', detail: { api: false } };
        const read = navigator.clipboard.readText().then(
          () => ({ status: 'supported', detail: { resolved: true } }),
          error => ({ status: 'unsupported', detail: { rejected: describe(error) } })
        );
        const pending = sleep(3000).then(() => ({ status: 'partial', detail: { pending: true, afterMs: 3000 } }));
        return Promise.race([read, pending]);
      },
      ['clipboard.read.noActivation']
    );

    await probe(
      'clipboard.read.noActivation',
      async () => {
        if (!navigator.clipboard?.readText) return { status: 'unsupported', detail: { api: false } };
        try {
          await navigator.clipboard.readText();
          return { status: 'supported', detail: { resolved: true } };
        } catch (error) {
          return { status: 'unsupported', detail: { rejected: describe(error) } };
        }
      },
      4000,
      { mayBlockMs: 20000, pending: [] }
    );

    target.remove();
  }

  runProbes().then(
    () =>
      invoke('desktop_engine_check_report', {
        report: {
          status: 'completed',
          startedAt,
          finishedAt: new Date().toISOString(),
          download: { name: downloadName },
          probes: results
        }
      }),
    error =>
      invoke('desktop_engine_check_report', {
        report: {
          status: 'failed',
          startedAt,
          error: describe(error),
          download: { name: downloadName },
          probes: results
        }
      })
  );
})();
