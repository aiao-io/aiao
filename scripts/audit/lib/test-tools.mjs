/** 测试工具的包名。版本归使用方定，发布包既不许锁死它们，也不许把它们打进产物。 */
export const TEST_TOOL =
  /^(?:vitest|@vitest\/.+|playwright(?:-core)?|@playwright\/.+|happy-dom|jsdom|@testing-library\/.+)$/;
