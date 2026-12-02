function storedDirectory(handle) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('download-settings', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('preferences');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction('preferences', handle ? 'readwrite' : 'readonly');
      const store = transaction.objectStore('preferences');
      const request = handle ? store.put(handle, 'directory') : store.get('directory');
      transaction.oncomplete = () => { database.close(); resolve(request.result); };
      transaction.onabort = () => { database.close(); reject(transaction.error); };
    };
  });
}

export const loadDirectory = () => storedDirectory();
export const rememberDirectory = (handle) => storedDirectory(handle);

export async function createUniqueFile(directory, filename) {
  const base = filename.slice(0, -4);
  for (let index = 0; ; index++) {
    const name = index ? `${base} (${index}).mp4` : filename;
    try { await directory.getFileHandle(name); }
    catch (error) {
      if (error.name === 'TypeMismatchError') continue;
      if (error.name !== 'NotFoundError') throw error;
      return directory.getFileHandle(name, { create: true });
    }
  }
}
