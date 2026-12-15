/// <reference lib="webworker" />

import { SqliteClient } from '@aiao/rx-adapter-sqlite';
import { expose } from 'comlink';

const client = new SqliteClient();

expose(client);
