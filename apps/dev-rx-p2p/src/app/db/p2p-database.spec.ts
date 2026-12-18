import { getEntityMetadata, getSyncCapability, getSyncType, type AiaoRx, type EntityType } from '@aiao/rx';
import { P2PFileManifestEntity } from '@aiao/rx-plugin-p2p';
import { StorageFileMeta } from '@aiao/rx-plugin-storage';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it } from 'vitest';
import { createP2PDatabase } from './p2p-database';

const capabilityOf = (rx: AiaoRx, entity: EntityType) =>
  getSyncCapability(getSyncType(getEntityMetadata(entity), rx.entitySync));

describe('createP2PDatabase', () => {
  let rx: AiaoRx | undefined;
  afterEach(async () => {
    await rx?.destroy();
    rx = undefined;
  });

  it('装 storage 插件存本机持有的字节：它的 metadata 只在本地库，不推也不拉；持有清单照常同步', () => {
    rx = createP2PDatabase('00000000-0000-4000-8000-000000000000', {} as SupabaseClient);
    rx.init();

    expect(rx.config.entities).toContain(StorageFileMeta);
    expect(capabilityOf(rx, StorageFileMeta)).toMatchObject({ pull: false, push: false });
    expect(capabilityOf(rx, P2PFileManifestEntity)).toMatchObject({ pull: true, push: true });
  });
});
