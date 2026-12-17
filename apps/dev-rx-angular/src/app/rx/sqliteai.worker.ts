/// <reference lib="webworker" />

import { SqliteaiClient } from '@aiao/rx-adapter-sqliteai';
import { expose } from 'comlink';

const client = new SqliteaiClient();

expose(client);
