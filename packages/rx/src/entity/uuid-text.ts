const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 文本是否为 UUID（大小写不敏感）。 */
export const isUuidText = (text: string): boolean => UUID_RE.test(text);
