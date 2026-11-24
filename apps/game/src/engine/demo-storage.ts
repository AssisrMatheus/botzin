// spec: docs/specs/game/scenes/match.md#recording-and-demo-playback
/** Opens the origin's database of browser demos. */
export const openDemoStore = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('botzin-demos', 1);

    /** Creates the demos store on the first visit. */
    request.onupgradeneeded = () => {
      request.result.createObjectStore('demos');
    };
    /** Reports why storage could not be accessed. */
    request.onerror = () => {
      reject(
        request.error ?? new Error('Could not access browser recordings.')
      );
    };
    /** Returns the database or the requested record. */
    request.onsuccess = () => {
      resolve(request.result);
    };
  });

/** Reads one value from the demo store and closes the connection. */
export const readDemo = async (key?: string) => {
  const database = await openDemoStore();

  try {
    return await new Promise<unknown>((resolve, reject) => {
      const store = database.transaction('demos').objectStore('demos');
      const request = key === undefined ? store.getAllKeys() : store.get(key);

      /** Reports why storage could not be accessed. */
      request.onerror = () => {
        reject(
          request.error ?? new Error('Could not access browser recordings.')
        );
      };
      /** Returns the database or the requested record. */
      request.onsuccess = () => {
        resolve(request.result);
      };
    });
  } finally {
    database.close();
  }
};

/** Lists recording names in slot order. */
export const listDemos = async () => {
  const names = await readDemo();

  return Array.isArray(names)
    ? names.filter(
        (name): name is string =>
          typeof name === 'string' && /^demo\d{3}$/u.test(name)
      )
    : [];
};

/** Removes the selected local recording and waits for its transaction to commit. */
export const deleteDemo = async (name: string) => {
  if (!/^demo\d{3}$/u.test(name)) throw new Error('Invalid recording name.');
  const database = await openDemoStore();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('demos', 'readwrite');
      tx.objectStore('demos').delete(name);
      /** Resolve only after deletion commits. */
      tx.oncomplete = () => {
        resolve();
      };
      /** Report an aborted transaction. */
      tx.onabort = () => {
        reject(tx.error ?? new Error('Could not delete recording.'));
      };
    });
  } finally {
    database.close();
  }
};
