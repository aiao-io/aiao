/**
 * 停用词门禁的豁免清单（ADMIN-US-228 步骤一）：键是协作词条目录里仍含停用说法的词条，值写明由哪条故事替换或改写。
 *
 * @remarks
 * 只列还没被替换的旧界面与还没改写完的词条；替换它的故事合入时同批删掉对应行，门禁会对「已不再违规」或「目录里已没有」的豁免报错。
 * 阶段 1 出口（ADMIN-US-228 步骤二）清单清空。
 */
export const retiredTermExemptions: Readonly<Record<string, string>> = {};
