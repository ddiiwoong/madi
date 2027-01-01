// 파일 — File System Access API와 그 핸들 보관.
//
// 핸들은 구조화 복제가 되므로 IndexedDB에 그대로 둔다. 창을 닫았다 열어도 '최근 문서'에 남고, 다시 쓸 때 권한만 한 번
// 더 묻는다(`requestPermission`은 사람이 누른 직후에만 된다 — 그래서 자동 저장이 아니라 열기 · 저장에서 부른다).
//
// 브라우저 타입 선언은 전역으로 덧쓰지 않는다 — lib.dom과 겹치면 형 검사가 깨진다. 필요한 만큼만 좁게 캐스팅한다.

import { documentKey, idFromKey } from "./keys.ts";

type Mode = "read" | "readwrite";

interface PermissionCapable {
  queryPermission?(descriptor: { mode: Mode }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: Mode }): Promise<PermissionState>;
}

interface PickerOptions {
  multiple?: boolean;
  suggestedName?: string;
  startIn?: string;
  types?: { description: string; accept: Record<string, string[]> }[];
}

interface Pickers {
  showOpenFilePicker?(options?: PickerOptions): Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?(options?: PickerOptions): Promise<FileSystemFileHandle>;
  queryLocalFonts?(): Promise<{ family: string }[]>;
}

const pickers = window as unknown as Pickers;

/** 열기 · 저장 창의 파일 종류. 마크다운을 앞에 두되 `.txt` · `.log`도 받는다(`core/kind.ts`와 같은 범위). */
const types: { description: string; accept: Record<string, string[]> }[] = [
  { description: "마크다운", accept: { "text/markdown": [".md", ".markdown", ".mdown", ".mkd"] } },
  { description: "글", accept: { "text/plain": [".txt", ".log"] } },
];

export const supported = typeof pickers.showOpenFilePicker === "function";

/** 사람이 창을 닫았는가. 브라우저는 취소를 `AbortError`로 알린다 — 그 밖의 것은 진짜 실패다. */
function cancelled(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

const db = openDatabase();
/** 이 창에서 쓰는 열쇠 → 핸들. IndexedDB가 막혀 있어도(사생활 보호 모드) 이 창 안에서는 저장이 된다. */
const live = new Map<string, FileSystemFileHandle>();

interface Entry {
  id: string;
  name: string;
  handle: FileSystemFileHandle;
  openedAt: number;
}

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open("madi-chromeos", 1);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("handles")) {
        request.result.createObjectStore("handles", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const database = await db;
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const request = run(database.transaction("handles", mode).objectStore("handles"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function entries(): Promise<Entry[]> {
  const all = await transact<Entry[]>("readonly", (store) => store.getAll() as IDBRequest<Entry[]>);
  return all ?? [];
}

/** 같은 파일이면 전에 쓰던 열쇠를 다시 쓴다 — 최근 문서에 같은 파일이 두 줄로 쌓이지 않게. */
async function keyFor(handle: FileSystemFileHandle): Promise<string> {
  for (const entry of await entries()) {
    try {
      if (await entry.handle.isSameEntry(handle)) return documentKey(entry.id, handle.name);
    } catch {
      // 핸들이 더 이상 쓸 수 없다 — 다음 것을 본다.
    }
  }
  return documentKey(crypto.randomUUID(), handle.name);
}

async function remember(key: string, handle: FileSystemFileHandle): Promise<void> {
  live.set(key, handle);
  const id = idFromKey(key);
  if (id === null) return;
  await transact("readwrite", (store) =>
    store.put({ id, name: handle.name, handle, openedAt: Date.now() } satisfies Entry),
  );
}

async function handleFor(key: string): Promise<FileSystemFileHandle> {
  const known = live.get(key);
  if (known) return known;
  const id = idFromKey(key);
  const entry = id === null ? null : await transact<Entry>("readonly", (store) => store.get(id) as IDBRequest<Entry>);
  if (!entry?.handle) throw new Error("이 문서의 파일을 더 이상 찾을 수 없습니다");
  live.set(key, entry.handle);
  return entry.handle;
}

async function allow(handle: FileSystemFileHandle, mode: Mode): Promise<void> {
  const capable = handle as FileSystemFileHandle & PermissionCapable;
  if (!capable.queryPermission) return; // 권한 API가 없는 브라우저 — 그냥 해 본다.
  if ((await capable.queryPermission({ mode })) === "granted") return;
  if ((await capable.requestPermission?.({ mode })) === "granted") return;
  throw new Error(mode === "readwrite" ? "이 파일에 쓸 권한이 없습니다" : "이 파일을 읽을 권한이 없습니다");
}

export async function fileFromHandle(handle: FileSystemFileHandle): Promise<{ key: string; name: string; bytes: Uint8Array }> {
  await allow(handle, "read");
  const key = await keyFor(handle);
  await remember(key, handle);
  const file = await handle.getFile();
  return { key, name: handle.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

export async function pickOpen(): Promise<{ key: string; name: string; bytes: Uint8Array }[]> {
  if (!pickers.showOpenFilePicker) throw new Error("이 브라우저는 파일 열기를 지원하지 않습니다");
  let handles: FileSystemFileHandle[];
  try {
    handles = await pickers.showOpenFilePicker({ multiple: true, types, startIn: "documents" });
  } catch (error) {
    if (cancelled(error)) return [];
    throw error; // 진짜 실패를 취소로 삼키면 아무 일도 안 일어난 것처럼 보인다.
  }
  const files = [];
  for (const handle of handles) files.push(await fileFromHandle(handle));
  return files;
}

export async function pickSave(
  suggestedName: string,
  bytes: Uint8Array,
): Promise<{ key: string; name: string; bytes: Uint8Array } | null> {
  if (!pickers.showSaveFilePicker) throw new Error("이 브라우저는 파일 저장을 지원하지 않습니다");
  let handle: FileSystemFileHandle;
  try {
    handle = await pickers.showSaveFilePicker({ suggestedName, types, startIn: "documents" });
  } catch (error) {
    if (cancelled(error)) return null;
    throw error;
  }
  await allow(handle, "readwrite");
  const key = await keyFor(handle);
  await remember(key, handle);
  await writeTo(handle, bytes);
  return { key, name: handle.name, bytes };
}

export async function write(key: string, bytes: Uint8Array): Promise<void> {
  const handle = await handleFor(key);
  await allow(handle, "readwrite");
  await writeTo(handle, bytes);
}

async function writeTo(handle: FileSystemFileHandle, bytes: Uint8Array): Promise<void> {
  const writable = await handle.createWritable();
  try {
    // 바이트 그대로 — 글로 바꾸지 않는다(인코딩 · 줄 끝은 편집기가 이미 정했다).
    await writable.write(bytes as unknown as BufferSource);
  } finally {
    await writable.close();
  }
}

export async function read(key: string): Promise<{ key: string; name: string; bytes: Uint8Array }> {
  const handle = await handleFor(key);
  await allow(handle, "read");
  const file = await handle.getFile();
  return { key, name: handle.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

export async function recents(): Promise<{ path: string; name: string; detail: string }[]> {
  const list = (await entries()).sort((left, right) => right.openedAt - left.openedAt).slice(0, 20);
  return list.map((entry) => ({
    path: documentKey(entry.id, entry.name),
    name: entry.name,
    detail: new Date(entry.openedAt).toLocaleString("ko-KR"),
  }));
}

export async function localFonts(): Promise<string[]> {
  if (!pickers.queryLocalFonts) return [];
  try {
    const fonts = await pickers.queryLocalFonts();
    return [...new Set(fonts.map((font) => font.family))].sort((left, right) => left.localeCompare(right, "ko"));
  } catch {
    return []; // 권한을 주지 않았다 — 편집기는 빈 목록을 '고를 것이 없다'로 다룬다.
  }
}
