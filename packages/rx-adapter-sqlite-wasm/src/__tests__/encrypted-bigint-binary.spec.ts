import { runBigIntBinaryEncryptedSuite } from '@aiao/rx-test/encrypted';

import { sqliteWasmEncryptedFactory } from './sqlite-wasm-factory.js';

runBigIntBinaryEncryptedSuite({ factory: sqliteWasmEncryptedFactory });
