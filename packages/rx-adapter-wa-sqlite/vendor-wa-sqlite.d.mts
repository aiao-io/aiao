import type { Plugin } from 'vite';

export const WA_SQLITE_ROOT: string;
export const TYPES_FILE: string;
export const WA_SQLITE_SUBPATHS: string[];
export const VENDORED_FILES: string[];
export const VENDORED_PATHS: Record<string, string>;
export function vendoredTypes(source: string): string;
export function renderTypes(): Promise<string>;
export function vendorWaSqlite(options?: { files?: string[] }): Plugin;
