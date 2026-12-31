/**
 * An in-memory `FileSystemDirectoryHandle`: the platform object
 * `BrowserFileSystem` runs over, for tests (and the `FilePicker` double)
 * under Node, with no OPFS. It follows the platform's rules: a writable
 * writes to a swap copy that replaces the file on `close`, a missing entry
 * rejects `NotFoundError`, a kind mismatch `TypeMismatchError`, removing a
 * non-empty directory without `recursive` `InvalidModificationError`. A
 * file's sync access handle writes in place and locks the file until it
 * closes: another sync access handle or a writable rejects
 * `NoModificationAllowedError` meanwhile.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import type {
  DirectoryHandleLike,
  FileHandleLike,
  FileLike,
  HandleEntryLike,
  SyncAccessHandleLike,
  WritableLike,
} from "./BrowserFileSystem.ts";

/** A file's stored state: its bytes and a modification stamp. */
interface Stored {
  bytes: Uint8Array<ArrayBuffer>;
  lastModified: number;
  locked: boolean;
}

/** Shared by every handle of one tree: a clock that only moves on writes. */
interface Clock {
  now: number;
}

const domError = (name: string, message: string): DOMException => new DOMException(message, name);

const snapshot = (stored: Stored): FileLike => {
  const bytes = stored.bytes.slice();
  return {
    size: bytes.length,
    lastModified: stored.lastModified,
    slice: (start, end) => ({
      arrayBuffer: () => Promise.resolve(bytes.slice(start, end).buffer),
    }),
  };
};

class MemoryWritable implements WritableLike {
  readonly #stored: Stored;
  readonly #clock: Clock;
  #swap: Uint8Array<ArrayBuffer>;
  #position = 0;
  constructor(stored: Stored, clock: Clock, keepExistingData: boolean) {
    this.#stored = stored;
    this.#clock = clock;
    this.#swap = keepExistingData ? stored.bytes.slice() : new Uint8Array();
  }
  write(data: Uint8Array<ArrayBuffer>): Promise<void> {
    const end = this.#position + data.length;
    const grown = new Uint8Array(Math.max(end, this.#swap.length));
    grown.set(this.#swap);
    grown.set(data, this.#position);
    this.#swap = grown;
    this.#position = end;
    return Promise.resolve();
  }
  seek(position: number): Promise<void> {
    this.#position = position;
    return Promise.resolve();
  }
  truncate(size: number): Promise<void> {
    const resized = new Uint8Array(size);
    resized.set(this.#swap.subarray(0, size));
    this.#swap = resized;
    this.#position = Math.min(this.#position, size);
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.#clock.now += 1;
    this.#stored.bytes = this.#swap;
    this.#stored.lastModified = this.#clock.now;
    return Promise.resolve();
  }
}

class MemorySyncAccessHandle implements SyncAccessHandleLike {
  readonly #stored: Stored;
  readonly #clock: Clock;
  #open = true;
  constructor(stored: Stored, clock: Clock) {
    this.#stored = stored;
    this.#clock = clock;
  }
  #check(): void {
    if (!this.#open) throw domError("InvalidStateError", "the access handle is closed");
  }
  read(buffer: Uint8Array, options?: { readonly at?: number }): number {
    this.#check();
    const at = options?.at ?? 0;
    const bytes = this.#stored.bytes.subarray(at, at + buffer.length);
    buffer.set(bytes);
    return bytes.length;
  }
  write(buffer: Uint8Array, options?: { readonly at?: number }): number {
    this.#check();
    const at = options?.at ?? 0;
    const end = at + buffer.length;
    if (end > this.#stored.bytes.length) {
      const grown = new Uint8Array(end);
      grown.set(this.#stored.bytes);
      this.#stored.bytes = grown;
    }
    this.#stored.bytes.set(buffer, at);
    this.#clock.now += 1;
    this.#stored.lastModified = this.#clock.now;
    return buffer.length;
  }
  truncate(size: number): void {
    this.#check();
    const resized = new Uint8Array(size);
    resized.set(this.#stored.bytes.subarray(0, size));
    this.#stored.bytes = resized;
  }
  getSize(): number {
    this.#check();
    return this.#stored.bytes.length;
  }
  flush(): void {
    this.#check();
  }
  close(): void {
    if (this.#open) this.#stored.locked = false;
    this.#open = false;
  }
}

const locked = (name: string) =>
  Promise.reject(domError("NoModificationAllowedError", `${name} is locked by an access handle`));

class MemoryFileHandle implements FileHandleLike {
  readonly kind = "file";
  readonly name: string;
  readonly #stored: Stored;
  readonly #clock: Clock;
  constructor(name: string, stored: Stored, clock: Clock) {
    this.name = name;
    this.#stored = stored;
    this.#clock = clock;
  }
  getFile(): Promise<FileLike> {
    return Promise.resolve(snapshot(this.#stored));
  }
  createWritable(options?: { readonly keepExistingData?: boolean }): Promise<WritableLike> {
    if (this.#stored.locked) return locked(this.name);
    return Promise.resolve(
      new MemoryWritable(this.#stored, this.#clock, options?.keepExistingData === true),
    );
  }
  createSyncAccessHandle(): Promise<SyncAccessHandleLike> {
    if (this.#stored.locked) return locked(this.name);
    this.#stored.locked = true;
    return Promise.resolve(new MemorySyncAccessHandle(this.#stored, this.#clock));
  }
}

type Node = { readonly kind: "file"; readonly stored: Stored } | MemoryDirectoryHandle;

class MemoryDirectoryHandle implements DirectoryHandleLike {
  readonly kind = "directory";
  readonly name: string;
  readonly #children: Array<{ readonly name: string; readonly node: Node }> = [];
  readonly #clock: Clock;
  constructor(name: string, clock: Clock) {
    this.name = name;
    this.#clock = clock;
  }
  #find(name: string): Option.Option<Node> {
    return Option.map(
      Array.findFirst(this.#children, (child) => child.name === name),
      (child) => child.node,
    );
  }
  #checkName(name: string): Option.Option<DOMException> {
    return name === "" || name === "." || name === ".." || name.includes("/")
      ? Option.some(domError("TypeError", `invalid name "${name}"`))
      : Option.none();
  }
  getDirectoryHandle(
    name: string,
    options?: { readonly create?: boolean },
  ): Promise<DirectoryHandleLike> {
    return this.#get(name, "directory", options?.create === true).then((node) => {
      if (node.kind === "directory") return node;
      throw domError("TypeMismatchError", `${name} is a file`);
    });
  }
  getFileHandle(name: string, options?: { readonly create?: boolean }): Promise<FileHandleLike> {
    return this.#get(name, "file", options?.create === true).then((node) => {
      if (node.kind === "file") return new MemoryFileHandle(name, node.stored, this.#clock);
      throw domError("TypeMismatchError", `${name} is a directory`);
    });
  }
  removeEntry(name: string, options?: { readonly recursive?: boolean }): Promise<void> {
    const index = Array.findFirstIndex(this.#children, (child) => child.name === name);
    if (Option.isNone(index)) {
      return Promise.reject(domError("NotFoundError", `${name} does not exist`));
    }
    const node = this.#children[index.value]?.node;
    if (node instanceof MemoryDirectoryHandle && !node.isEmpty() && options?.recursive !== true) {
      return Promise.reject(domError("InvalidModificationError", `${name} is not empty`));
    }
    this.#children.splice(index.value, 1);
    return Promise.resolve();
  }
  async *entries(): AsyncIterableIterator<readonly [string, HandleEntryLike]> {
    yield* Array.map([...this.#children], (child): readonly [string, HandleEntryLike] => [
      child.name,
      { kind: child.node.kind, name: child.name },
    ]);
  }
  isEmpty(): boolean {
    return Array.isReadonlyArrayEmpty(this.#children);
  }
  #get(name: string, kind: Node["kind"], create: boolean): Promise<Node> {
    const invalid = this.#checkName(name);
    if (Option.isSome(invalid)) return Promise.reject(invalid.value);
    const found = this.#find(name);
    if (Option.isSome(found)) return Promise.resolve(found.value);
    if (!create) return Promise.reject(domError("NotFoundError", `${name} does not exist`));
    const node: Node =
      kind === "directory"
        ? new MemoryDirectoryHandle(name, this.#clock)
        : {
            kind: "file",
            stored: { bytes: new Uint8Array(), lastModified: this.#clock.now, locked: false },
          };
    this.#children.push({ name, node });
    return Promise.resolve(node);
  }
}

/**
 * A fresh, empty in-memory directory named `name` (default `""`, as the
 * OPFS root is).
 *
 * @example
 * ```ts
 * import { make } from "@thomasfosterau/effect-platform-worker-shared/MemoryFileSystemHandle"
 *
 * const root = make()
 * root.getFileHandle("a.txt", { create: true }).then((file) => console.log(file.name)) // "a.txt"
 * ```
 *
 * @since 0.1.0
 * @category constructors
 */
export const make = (name = ""): DirectoryHandleLike => new MemoryDirectoryHandle(name, { now: 0 });
