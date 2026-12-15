/** @type {import('@aiao/rx-adapter-sqliteai').SqliteaiOptions} */
export const sqliteaiOptionsContract = {
  opfs: true,
  opfsFallback: 'throw'
};

/**
 * @param {import('@aiao/rx-adapter-sqliteai').GenerateSqlResult} result
 * @returns {import('@aiao/rx-adapter-sqliteai').GenerateSqlResult}
 */
export const acceptGenerateSqlResult = result => result;
