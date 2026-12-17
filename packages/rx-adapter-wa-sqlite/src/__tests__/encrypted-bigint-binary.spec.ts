import { runBigIntBinaryEncryptedSuite } from '@aiao/rx-test/encrypted';

import { waSqliteEncryptedFactory } from './wa-sqlite-factory.js';

runBigIntBinaryEncryptedSuite({ factory: waSqliteEncryptedFactory });
