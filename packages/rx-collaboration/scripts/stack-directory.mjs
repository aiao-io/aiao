import path from 'node:path';
import { packageFiles } from '../dist/server/package-files.js';

/**
 * 一次性 Supabase 栈的 compose 文件与起停脚本所在的目录。它们与平台 SQL 同在 `docker` 下，按同一条规则找：装好的包里用包自带的一份，
 * 本仓库里用仓库根的 `docker`；不向上借用宿主同名的目录。
 */
export const stackDirectory = path.dirname((await packageFiles()).platform);
