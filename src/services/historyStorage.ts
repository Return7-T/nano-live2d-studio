import type { AvatarModel, HistoryRecordMeta } from '../types/rig';

const DB_NAME = 'nano_live2d_studio_db';
const DB_VERSION = 1;
const STORE_MODELS = 'models';
const ACTIVE_ID_KEY = 'nano_live2d_active_model_id';

interface StoredRecord {
  id: string;
  meta: HistoryRecordMeta;
  model: AvatarModel;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_MODELS)) {
        db.createObjectStore(STORE_MODELS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function estimateBytes(model: AvatarModel): number {
  let total = model.sourceImageUrl.length;
  for (const p of model.parts) total += p.imageUrl.length;
  return Math.round(total * 0.75);
}

export function getActiveModelId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_ID_KEY);
  } catch {
    return null;
  }
}

export function setActiveModelId(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_ID_KEY, id);
    else localStorage.removeItem(ACTIVE_ID_KEY);
  } catch {
    // ignore storage errors
  }
}

export async function saveHistoryModel(
  model: AvatarModel,
  sourceType: HistoryRecordMeta['sourceType'] = 'created'
): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_MODELS, 'readwrite');
  const store = tx.objectStore(STORE_MODELS);
  const record: StoredRecord = {
    id: model.id,
    meta: {
      id: model.id,
      name: model.name,
      thumbnailUrl: model.sourceImageUrl,
      width: model.width,
      height: model.height,
      partCount: model.parts.length,
      createdWith: model.createdWith,
      createdAt: model.createdAt,
      updatedAt: Date.now(),
      modelNote: model.modelNote,
      sizeBytes: estimateBytes(model),
      sourceType,
    },
    model,
  };
  store.put(record);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listHistoryMeta(): Promise<HistoryRecordMeta[]> {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_MODELS, 'readonly');
    const store = tx.objectStore(STORE_MODELS);
    const req = store.getAll();
    const rows = await new Promise<StoredRecord[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    return rows.map((r) => r.meta).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function loadHistoryModel(id: string): Promise<AvatarModel | null> {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_MODELS, 'readonly');
    const req = tx.objectStore(STORE_MODELS).get(id);
    const row = await new Promise<StoredRecord | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return row?.model || null;
  } catch {
    return null;
  }
}

export async function deleteHistoryModel(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(STORE_MODELS, 'readwrite');
  tx.objectStore(STORE_MODELS).delete(id);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function renameHistoryModel(id: string, nextName: string): Promise<void> {
  const existing = await loadHistoryModel(id);
  if (!existing) return;
  await saveHistoryModel({ ...existing, name: nextName });
}
