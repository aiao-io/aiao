/// <reference lib="webworker" />

import { WaSqliteClient } from '@aiao/rx-adapter-wa-sqlite';
import { expose } from 'comlink';

const client = new WaSqliteClient();

expose(client);
