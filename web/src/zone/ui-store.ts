/** Projects on this device. IndexedDB, one record per project. */
import type { Project } from "./ui-project";

const NAME = "buja-studio", STORE = "projects";
let opened: Promise<IDBDatabase> | undefined;
function open(): Promise<IDBDatabase> {
  return opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, {keyPath: "id"}).createIndex("zone", "zone");
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); opened = undefined; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error("blocked"));
  }).catch(e => { opened = undefined; throw e; });
}
async function act<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const change = db.transaction(STORE, mode), request = work(change.objectStore(STORE));
    change.oncomplete = () => resolve(request.result);
    change.onerror = change.onabort = () => reject(change.error ?? request.error);
  });
}
export const saveProject = (project: Project) => act("readwrite", s => s.put(structuredClone(project)));
export const removeProject = (id: string) => act("readwrite", s => s.delete(id));
export const allProjects = async (): Promise<Project[]> =>
  (await act<Project[]>("readonly", s => s.getAll())).sort((a, b) => b.updated.localeCompare(a.updated));
