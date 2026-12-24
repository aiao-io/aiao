/**
 * 单元测试用的内存 OPFS 与 Web Locks：只实现本应用用到的句柄方法，语义照浏览器——
 * 可写流先写交换区，`close()` 才整体替换目标文件；`getFileHandle({ create })` 建出的空文件立刻可见；
 * 目录被删之后，之前拿到的句柄再列举就抛 `NotFoundError`。
 */

/** 写失败注入：下一次写入路径以 `prefix` 开头的文件时抛出。 */
export interface WriteFaults {
  next: { readonly prefix: string; readonly error: Error } | null;
}

type WriteCommand = { readonly type: 'write'; readonly position: number; readonly data: Uint8Array };
type WriteInput = Blob | Uint8Array | string | WriteCommand;

const isCommand = (input: WriteInput): input is WriteCommand =>
  typeof input === 'object' && !(input instanceof Blob) && !ArrayBuffer.isView(input);

const bytesOf = async (data: Blob | Uint8Array | string): Promise<Uint8Array> => {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  return data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data.slice();
};

/** 内存里的 OPFS 文件。 */
export class MemoryFileHandle {
  readonly kind = 'file' as const;
  bytes: Uint8Array = new Uint8Array(0);

  constructor(
    readonly name: string,
    readonly path: string,
    private readonly faults: WriteFaults
  ) {}

  async getFile(): Promise<File> {
    return new File([this.bytes.slice()], this.name);
  }

  async createWritable() {
    let draft: Uint8Array = new Uint8Array(0);
    let cursor = 0;
    const writeAt = async (position: number, data: Blob | Uint8Array | string): Promise<void> => {
      this.#failIfInjected();
      const bytes = await bytesOf(data);
      const next = new Uint8Array(Math.max(draft.length, position + bytes.length));
      next.set(draft);
      next.set(bytes, position);
      draft = next;
      cursor = position + bytes.length;
    };
    return {
      write: (input: WriteInput) => (isCommand(input) ? writeAt(input.position, input.data) : writeAt(cursor, input)),
      close: async () => {
        this.bytes = draft;
      },
      abort: async () => {
        draft = new Uint8Array(0);
      }
    };
  }

  #failIfInjected(): void {
    const fault = this.faults.next;
    if (!fault || !this.path.startsWith(fault.prefix)) return;
    this.faults.next = null;
    throw fault.error;
  }
}

/** 内存里的 OPFS 目录。 */
export class MemoryDirectoryHandle {
  #removed = false;
  readonly kind = 'directory' as const;
  readonly children = new Map<string, MemoryDirectoryHandle | MemoryFileHandle>();

  constructor(
    readonly path = '',
    private readonly faults: WriteFaults = { next: null }
  ) {}

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<MemoryDirectoryHandle> {
    const child = this.children.get(name);
    if (child instanceof MemoryFileHandle) throw new DOMException(name, 'TypeMismatchError');
    if (child) return child;
    if (!options?.create) throw new DOMException(name, 'NotFoundError');
    const created = new MemoryDirectoryHandle(`${this.path}${name}/`, this.faults);
    this.children.set(name, created);
    return created;
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<MemoryFileHandle> {
    const child = this.children.get(name);
    if (child instanceof MemoryDirectoryHandle) throw new DOMException(name, 'TypeMismatchError');
    if (child) return child;
    if (!options?.create) throw new DOMException(name, 'NotFoundError');
    const created = new MemoryFileHandle(name, `${this.path}${name}`, this.faults);
    this.children.set(name, created);
    return created;
  }

  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    const child = this.children.get(name);
    if (!child) throw new DOMException(name, 'NotFoundError');
    if (child instanceof MemoryDirectoryHandle && child.children.size > 0 && !options?.recursive) {
      throw new DOMException(name, 'InvalidModificationError');
    }
    this.children.delete(name);
    if (child instanceof MemoryDirectoryHandle) child.#removed = true;
  }

  async *entries(): AsyncIterableIterator<[string, MemoryDirectoryHandle | MemoryFileHandle]> {
    if (this.#removed) throw new DOMException(this.path, 'NotFoundError');
    yield* [...this.children.entries()];
  }

  /** 按 `a/b/c` 取文件内容；没有时为 null。 */
  read(path: string): Uint8Array | null {
    const [head, ...rest] = path.split('/');
    const child = this.children.get(head as string);
    if (rest.length === 0) return child instanceof MemoryFileHandle ? child.bytes : null;
    return child instanceof MemoryDirectoryHandle ? child.read(rest.join('/')) : null;
  }

  /** 按 `a/b/c` 放一个文件，中间的目录一并建好。 */
  async put(path: string, bytes: Uint8Array): Promise<void> {
    const [head, ...rest] = path.split('/');
    if (rest.length === 0) {
      (await this.getFileHandle(head as string, { create: true })).bytes = bytes;
      return;
    }
    await (await this.getDirectoryHandle(head as string, { create: true })).put(rest.join('/'), bytes);
  }

  /** 目录下全部文件的相对路径，按名字排序。 */
  files(): string[] {
    const paths = [...this.children].flatMap(([name, child]) =>
      child instanceof MemoryDirectoryHandle ? child.files().map(path => `${name}/${path}`) : [name]
    );
    return paths.sort();
  }
}

/** 当成浏览器的目录句柄交给被测代码。 */
export const asOpfs = (directory: MemoryDirectoryHandle): FileSystemDirectoryHandle =>
  directory as unknown as FileSystemDirectoryHandle;

/** 内存里的 Web Locks：只支持 `ifAvailable` 的排他锁，被占用时回调收到 null。 */
export class MemoryLocks {
  readonly held = new Set<string>();

  async request<T>(
    name: string,
    _options: { readonly ifAvailable: true },
    callback: (lock: { readonly name: string } | null) => Promise<T>
  ): Promise<T> {
    if (this.held.has(name)) return callback(null);
    this.held.add(name);
    try {
      return await callback({ name });
    } finally {
      this.held.delete(name);
    }
  }
}
