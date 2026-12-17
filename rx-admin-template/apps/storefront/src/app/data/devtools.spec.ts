import type { AiaoRx } from '@aiao/rx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectStorefrontDevTools, disconnectStorefrontDevTools } from './devtools';

const mocks = vi.hoisted(() => ({
  connector: {
    init: vi.fn(),
    disconnect: vi.fn()
  },
  getConnector: vi.fn()
}));

vi.mock('@aiao/rx-devtools', () => ({
  getDevToolsConnector: (options?: { capabilities: 'readonly' }) => {
    mocks.getConnector(options);
    return mocks.connector;
  }
}));

const database = (): AiaoRx => ({}) as unknown as AiaoRx;

afterEach(() => {
  disconnectStorefrontDevTools();
  vi.clearAllMocks();
});

describe('storefront DevTools attachment', () => {
  it('attaches once to the same database', () => {
    const rx = database();

    connectStorefrontDevTools(rx);
    connectStorefrontDevTools(rx);

    expect(mocks.connector.init).toHaveBeenCalledOnce();
    expect(mocks.connector.init).toHaveBeenCalledWith(rx, expect.any(Function));
    expect(mocks.getConnector).toHaveBeenCalledWith({ capabilities: 'readonly' });
    expect(mocks.connector.disconnect).not.toHaveBeenCalled();
  });

  it('disconnects the previous database before attaching the active database', () => {
    const previous = database();
    const active = database();

    connectStorefrontDevTools(previous);
    connectStorefrontDevTools(active);

    expect(mocks.connector.disconnect).toHaveBeenCalledOnce();
    expect(mocks.connector.disconnect.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.connector.init.mock.invocationCallOrder[1] ?? Number.POSITIVE_INFINITY
    );
    expect(mocks.connector.init).toHaveBeenLastCalledWith(active, expect.any(Function));
  });

  it('disconnects only the database currently attached', () => {
    const previous = database();
    const active = database();
    connectStorefrontDevTools(previous);
    connectStorefrontDevTools(active);

    disconnectStorefrontDevTools(previous);
    expect(mocks.connector.disconnect).toHaveBeenCalledOnce();

    disconnectStorefrontDevTools(active);
    expect(mocks.connector.disconnect).toHaveBeenCalledTimes(2);
  });
});
