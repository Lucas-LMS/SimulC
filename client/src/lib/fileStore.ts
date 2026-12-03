const DB_NAME = "cury-fluxo-files";
const STORE_NAME = "originals";
const BACKUP_STORE = "automatic-backups";
const MATERIAL_STORE = "material-handles";
const COVER_STORE = "book-covers";
const MAX_BACKUPS = 10;

const openDB = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 4);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
      if (!request.result.objectStoreNames.contains(BACKUP_STORE)) request.result.createObjectStore(BACKUP_STORE);
      if (!request.result.objectStoreNames.contains(MATERIAL_STORE)) request.result.createObjectStore(MATERIAL_STORE);
      if (!request.result.objectStoreNames.contains(COVER_STORE)) request.result.createObjectStore(COVER_STORE);
    };
    request.onblocked = () => reject(new Error("Armazenamento local bloqueado por outra aba aberta."));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Falha ao abrir o armazenamento de arquivos."));
  });

export const saveOriginalFile = async (id: string, file: File): Promise<void> => {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(file, id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Não foi possível guardar o arquivo local."));
    });
  } finally {
    db.close();
  }
};

export const getOriginalFile = async (id: string): Promise<Blob | null> => {
  const db = await openDB();
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(id);
      request.onsuccess = () => resolve((request.result as Blob | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error("Não foi possível ler o arquivo."));
    });
  } finally {
    db.close();
  }
};

export const deleteOriginalFile = async (id: string): Promise<void> => {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).delete(id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Não foi possível remover o arquivo."));
    });
  } finally {
    db.close();
  }
};

export interface AutomaticBackup {
  key: string;
  createdAt: string;
  workspaceJson: string;
}

export const saveAutomaticBackup = async (workspaceJson: string): Promise<void> => {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(BACKUP_STORE, "readwrite");
      const store = transaction.objectStore(BACKUP_STORE);
      const now = Date.now();
      const createdAt = new Date(now).toISOString();
      const key = new Date(Math.floor(now / (15 * 60 * 1000)) * (15 * 60 * 1000)).toISOString();
      store.put({ key, createdAt, workspaceJson } satisfies AutomaticBackup, key);
      const keys: IDBValidKey[] = [];
      const cursorRequest = store.openKeyCursor(null, "prev");
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (cursor) {
          keys.push(cursor.primaryKey);
          cursor.continue();
        } else {
          keys.slice(MAX_BACKUPS).forEach((oldKey) => store.delete(oldKey));
        }
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("Não foi possível criar o backup automático."));
    });
  } finally {
    db.close();
  }
};

export const listAutomaticBackups = async (): Promise<AutomaticBackup[]> => {
  const db = await openDB();
  try {
    return await new Promise<AutomaticBackup[]>((resolve, reject) => {
      const request = db.transaction(BACKUP_STORE, "readonly").objectStore(BACKUP_STORE).getAll();
      request.onsuccess = () =>
        resolve((request.result as AutomaticBackup[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      request.onerror = () => reject(request.error ?? new Error("Não foi possível ler os backups automáticos."));
    });
  } finally {
    db.close();
  }
};

export interface LocalFileHandleLike {
  kind: "file";
  name: string;
  getFile: () => Promise<File>;
  queryPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
}

export type StoredMaterialEntry = Blob | LocalFileHandleLike;

export const saveLocalMaterialEntry = async (id: string, entry: StoredMaterialEntry): Promise<void> => {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MATERIAL_STORE, "readwrite");
      tx.objectStore(MATERIAL_STORE).put(entry, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Não foi possível vincular o material localmente."));
    });
  } finally {
    db.close();
  }
};

export const saveLocalMaterialBatch = async (entries: Array<{ id: string; entry: StoredMaterialEntry }>): Promise<void> => {
  if (!entries.length) return;
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MATERIAL_STORE, "readwrite");
      const store = tx.objectStore(MATERIAL_STORE);
      for (const item of entries) {
        store.put(item.entry, item.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Não foi possível vincular os materiais localmente."));
    });
  } finally {
    db.close();
  }
};

export const inferMaterialMimeType = (fileName?: string, fallbackMime?: string): string => {
  if (fallbackMime && fallbackMime !== "application/octet-stream" && fallbackMime !== "text/plain") {
    return fallbackMime;
  }
  const lower = (fileName ?? "").toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".mkv")) return "video/x-matroska";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return fallbackMime || "application/pdf";
};

export const getLocalMaterialBlob = async (
  id: string,
  expectedMimeType?: string,
  fileName?: string,
): Promise<Blob | null> => {
  const db = await openDB();
  try {
    const entry = await new Promise<StoredMaterialEntry | null>((resolve, reject) => {
      const request = db.transaction(MATERIAL_STORE, "readonly").objectStore(MATERIAL_STORE).get(id);
      request.onsuccess = () => resolve((request.result as StoredMaterialEntry | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error("Não foi possível acessar o material local."));
    });
    if (!entry) return null;
    let rawBlob: Blob | null = null;
    if (entry instanceof Blob) {
      rawBlob = entry;
    } else if (typeof entry.getFile === "function") {
      const perm = entry.queryPermission ? await entry.queryPermission({ mode: "read" }) : "granted";
      if (perm !== "granted" && entry.requestPermission) {
        const nextPerm = await entry.requestPermission({ mode: "read" });
        if (nextPerm !== "granted") {
          throw new Error("Permissão de leitura da pasta local não foi concedida neste navegador.");
        }
      }
      rawBlob = await entry.getFile();
    }
    if (!rawBlob) return null;
    const effectiveMime = inferMaterialMimeType(fileName, rawBlob.type || expectedMimeType);
    if (rawBlob.type === effectiveMime) return rawBlob;
    return new Blob([rawBlob], { type: effectiveMime });
  } finally {
    db.close();
  }
};

export const deleteLocalMaterialEntry = async (id: string): Promise<void> => {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MATERIAL_STORE, "readwrite");
      tx.objectStore(MATERIAL_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Não foi possível remover o vínculo local."));
    });
  } finally {
    db.close();
  }
};

export const saveProjectCover = async (projectKey: string, dataUrl: string): Promise<void> => {
  const db = await openDB();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(COVER_STORE, "readwrite");
      tx.objectStore(COVER_STORE).put(dataUrl, projectKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Não foi possível salvar a capa local."));
    });
  } finally {
    db.close();
  }
};

export const listProjectCovers = async (): Promise<Record<string, string>> => {
  if (typeof indexedDB === "undefined") return {};
  const db = await openDB();
  try {
    return await new Promise<Record<string, string>>((resolve, reject) => {
      const result: Record<string, string> = {};
      const request = db.transaction(COVER_STORE, "readonly").objectStore(COVER_STORE).openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          if (typeof cursor.key === "string" && typeof cursor.value === "string" && !cursor.key.startsWith("masterplan:")) {
            result[cursor.key] = cursor.value;
          }
          cursor.continue();
        } else {
          resolve(result);
        }
      };
      request.onerror = () => reject(request.error ?? new Error("Não foi possível carregar capas locais."));
    });
  } finally {
    db.close();
  }
};

export const saveMasterplanPreview = async (previewKey: string, dataUrl: string): Promise<void> => {
  if (typeof indexedDB === "undefined") return;
  const fullKey = previewKey.startsWith("masterplan:") ? previewKey : `masterplan:${previewKey}`;
  await saveProjectCover(fullKey, dataUrl);
};

export const getMasterplanPreview = async (previewKey: string): Promise<string | null> => {
  if (typeof indexedDB === "undefined" || !previewKey) return null;
  const fullKey = previewKey.startsWith("masterplan:") ? previewKey : `masterplan:${previewKey}`;
  const db = await openDB();
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const request = db.transaction(COVER_STORE, "readonly").objectStore(COVER_STORE).get(fullKey);
      request.onsuccess = () => resolve(typeof request.result === "string" ? request.result : null);
      request.onerror = () => reject(request.error ?? new Error("Não foi possível carregar preview da masterplan."));
    });
  } finally {
    db.close();
  }
};
