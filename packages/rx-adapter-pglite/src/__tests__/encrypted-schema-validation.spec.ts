import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

@Entity({
  name: 'InvalidPGliteEncryptedPrimary',
  properties: [{ name: 'secretId', type: PropertyType.string, primary: true, encrypted: true }]
})
class InvalidPGliteEncryptedPrimary extends EntityBase {}

describe('AiaoRxAdapterPGlite encrypted schema validation', () => {
  it('rejects an encrypted primary key during connect', async () => {
    const db = new AiaoRx({
      context: { userId: 'userId' },
      dbName: `db-invalid-encrypted-${Date.now()}`,
      entities: [InvalidPGliteEncryptedPrimary],
      sync: {
        local: { adapter: 'pglite' },
        type: SyncType.None
      }
    });
    const adapter = new AiaoRxAdapterPGlite(db, { store: 'memory' });

    try {
      await expect(adapter.connect()).rejects.toMatchObject({ code: 'encrypted_pk_forbidden' });
    } finally {
      await adapter.disconnect();
    }
  });
});
