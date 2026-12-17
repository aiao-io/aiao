import { runBigIntBinaryEncryptedSuite } from '@aiao/rx-test/encrypted';

import { sqliteOfficialEncryptedFactory } from './sqlite-official-factory.js';

runBigIntBinaryEncryptedSuite({ factory: sqliteOfficialEncryptedFactory });
