# @aiao/rx-adapter-encrypted

Local field-level **AES-GCM-256** envelope encryption for [`@aiao/rx`](../rx).
Plugs into the SQLite-core / PGlite / wa-sqlite / sqliteai adapters with
zero-plaintext-at-rest guarantees on the structural database files,
change log, query cache and history snapshots.

> **For now, do not combine it with cloud sync**: the data cannot be decrypted
> after switching devices. Each local database generates its own random keyring
> identity, so another device, or a rebuilt local database, cannot decrypt the
> synced ciphertext even with the same key.

---

## Install

```bash
pnpm add @aiao/rx-adapter-encrypted
```

Peer of any local SQLite-family adapter
(`@aiao/rx-adapter-wa-sqlite`, `@aiao/rx-adapter-pglite`,
`@aiao/rx-adapter-sqlite-wasm`, `@aiao/rx-adapter-sqliteai`).
Not needed for Supabase or remote-only adapters.

---

## Quickstart

```ts
import { Entity, EntityBase, PropertyType, AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';

@Entity({
  name: 'User',
  tableName: 'users',
  properties: [
    { name: 'displayName', type: PropertyType.string },
    { name: 'email', type: PropertyType.string, encrypted: true }
  ]
})
class User extends EntityBase {
  displayName!: string;
  email!: string;
}

const rx = new AiaoRx({
  dbName: 'app.db',
  context: { userId: 'current-user' },
  entities: [User],
  sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
});

rx.adapter('wa-sqlite', async db => new AiaoRxAdapterWaSqlite(db, { vfs: 'OPFSAdaptiveVFS' }));
await rx.connect('wa-sqlite');

const adapter = await rx.getAdapter('wa-sqlite');

await adapter.encryption.unlock({
  passphrase: 'correct horse battery staple'
  // idleTimeoutMs: 10 * 60_000  // override default 5-minute auto-lock
  // idleTimeoutMs: 0            // disable auto-lock
});

await rx.entityManager.getRepository(User).create(
  new User({
    displayName: 'Ada',
    email: 'ada@example.com' // encrypted at rest
  })
);
```

---

## Public API

```ts
import {
  // Keyring lifecycle
  Keyring,
  createKeyring,
  type UnlockOptions,
  type PassphraseUnlockOptions,
  type KeyBytesUnlockOptions,
  type CryptoKeyUnlockOptions,
  type KeyProviderUnlockOptions,
  type LegacyEnvelopePolicy,

  // Envelope codec
  encodeEnvelope,
  decodeEnvelope,
  isEnvelope,
  buildAAD,
  ENVELOPE_VERSION,
  ENVELOPE_ALG,
  type CryptoEnvelope,
  type EnvelopeVersion,

  // Schema + query validators
  validateEncryptedPropertyMetadata,
  validateFTSRegistrationAgainstEncryptedColumns,
  validateQueryAgainstEncryptedColumns,
  type EncryptedAwareEntity,

  // Typed errors
  EncryptedError,
  EncryptedConfigurationError,
  EncryptedDecryptError,
  EncryptedLockedError,
  EncryptedQueryError,
  EncryptedUnlockError,
  type EncryptedErrorCode,
  type EncryptedErrorInit,

  // Keyring persistence binding
  type KeyringRow,
  type KeyringStorageBinding,

  // Verifier sentinel constant
  VERIFIER_SENTINEL
} from '@aiao/rx-adapter-encrypted';

import { scanForPlaintext, type ScanHit } from '@aiao/rx-adapter-encrypted/testing';
```

Refer to the TSDoc on each export for its security and lifecycle contract.

---

## Guarantees

| Spec   | Guarantee                                                                                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FR-001 | Schema validation rejects encrypted PK / FK / index / unique / sortable / FTS / computed columns                                                                          |
| FR-002 | Envelope text form `v\|alg\|kid\|iv\|ct\|tag`; new writes use v2                                                                                                          |
| FR-003 | AES-GCM-256 with a unique 96-bit IV; length-prefixed AAD binds the database, entity namespace, table, column, typed ID and `kid`                                          |
| FR-004 | `unlock()` accepts exactly one of `passphrase` / `keyBytes` / `key` / `keyProvider`                                                                                       |
| FR-005 | All encrypted columns are emitted as `TEXT` regardless of logical type                                                                                                    |
| FR-006 | Zero plaintext in DB files, `rx_change` patches, query cache, history snapshots                                                                                           |
| US-804 | Encrypted bigint is signed 64-bit decimal; binary copies the current Uint8Array view and restores an independent Uint8Array                                               |
| FR-007 | Filter / order / group / projection over encrypted columns throws `EncryptedQueryError`; FTS registration throws `EncryptedConfigurationError('encrypted_fts_forbidden')` |
| FR-008 | Locked-state reads throw `EncryptedLockedError`; idle auto-lock after `5 min` (configurable, `0` disables)                                                                |
| FR-009 | `unlock()` verifies passphrase against persisted `verifier` probe; wrong passphrase never retains key                                                                     |

---

## Migrating v1 Envelopes

v1 entity envelopes are rejected by default because their AAD does not bind the
entity namespace and uses ambiguous delimiter boundaries. Enable legacy reads
only for a bounded migration:

```ts
await adapter.encryption.unlock({
  passphrase: 'correct horse battery staple',
  legacyEnvelopePolicy: 'migration'
});
```

Read and rewrite every encrypted entity while this policy is active. Every
write produces v2. After the rewrite, lock and unlock without
`legacyEnvelopePolicy`; any remaining v1 entity envelope then fails with
`EncryptedDecryptError.code === 'legacy_envelope_forbidden'`. Existing v1
keyring verifiers remain readable during unlock so a legacy database can enter
the migration flow. A failed v2 authentication is never retried with v1 AAD.

---

## What this package does NOT do (MVP)

- No full-database encryption — only declared columns are sealed.
- No native keychain / passkey / WebAuthn — bring your own passphrase or key bytes.
- No searchable encryption — `where` / `order` / `group` / FTS on encrypted columns is rejected.
- No key rotation — single `kid` per database for the MVP.
- No audit log — decrypt failures throw, not persisted.
- No automatic migration of existing tables — tables created by releases up to 0.0.28 keep the old plaintext column `DEFAULT` text (in `sqlite_master` on SQLite, in the column-default catalog `pg_attrdef` on PGlite); the current version no longer writes it on either backend. On SQLite, rebuild the table (export, drop, recreate, import) to remove it; on PGlite, `ALTER TABLE … ALTER COLUMN … DROP DEFAULT` removes it.
- No automatic relock on tab visibility — subscribe to `document.visibilitychange` yourself.

---

## License

MIT
