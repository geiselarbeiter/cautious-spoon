// Scramjet 1.x öffnet seine Datenbank an manchen Stellen, ohne die Tabellen anzulegen.
// Passiert das zuerst, bleibt sie leer und der Proxy startet nie wieder.
self.ensureScramjetDb = () =>
  new Promise((resolve, reject) => {
    const stores = ["config", "cookies", "redirectTrackers", "referrerPolicies", "publicSuffixList"];
    const request = indexedDB.open("$scramjet", 1);
    request.onupgradeneeded = () => stores.forEach((name) => request.result.createObjectStore(name));
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const complete = stores.every((name) => request.result.objectStoreNames.contains(name));
      request.result.close();
      resolve(complete);
    };
  });
