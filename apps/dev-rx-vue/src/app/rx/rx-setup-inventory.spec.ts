import { describe, expect, it } from 'vitest';

const setupModules = import.meta.glob('./setup_rx_*', {
  eager: true,
  import: 'default',
  query: '?raw'
});

describe('AiaoRX setup inventory', () => {
  it('keeps only the production sqlite-wasm setup', () => {
    expect(Object.keys(setupModules)).toEqual(['./setup_rx_sqlite-wasm.ts']);
  });
});
