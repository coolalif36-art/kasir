export interface SafetySnapshotCounts {
  products: number;
  transactions: number;
  members: number;
  branches: number;
  bundles: number;
  siplahOrders: number;
  consignments: number;
  purchases: number;
  distributors: number;
  stockLogs: number;
}

export interface SafetySnapshotRecord {
  id: string;
  label: string;
  createdAt: string;
  storeName: string;
  sizeBytes: number;
  counts: SafetySnapshotCounts;
  payload: Record<string, unknown>;
}

const DB_NAME = 'pos_safety_snapshots_v1';
const STORE_NAME = 'snapshots';
const MAX_SNAPSHOTS = 6;

function openSnapshotDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function extractBackupCounts(payload: Record<string, unknown>): {
  storeName: string;
  counts: SafetySnapshotCounts;
} {
  const dataObj =
    payload && typeof payload.data === 'object' && payload.data !== null
      ? (payload.data as Record<string, unknown>)
      : payload;
  const storeObj =
    dataObj && typeof dataObj.store === 'object' && dataObj.store !== null
      ? (dataObj.store as { name?: string })
      : {};
  const arrLen = (key: string) =>
    Array.isArray(dataObj?.[key]) ? (dataObj[key] as unknown[]).length : 0;

  return {
    storeName: storeObj.name || 'Toko',
    counts: {
      products: arrLen('products'),
      transactions: arrLen('transactions'),
      members: arrLen('members'),
      branches: arrLen('branches'),
      bundles: arrLen('bundles'),
      siplahOrders: arrLen('siplahOrders'),
      consignments: arrLen('consignments'),
      purchases: arrLen('purchases'),
      distributors: arrLen('distributors'),
      stockLogs: arrLen('stockLogs'),
    },
  };
}

export async function listSafetySnapshots(): Promise<SafetySnapshotRecord[]> {
  const db = await openSnapshotDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (Array.isArray(req.result) ? req.result : []) as SafetySnapshotRecord[];
        rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function saveSafetySnapshot(
  label: string,
  payload: Record<string, unknown>
): Promise<SafetySnapshotRecord | null> {
  const db = await openSnapshotDb();
  if (!db) return null;

  const { storeName, counts } = extractBackupCounts(payload);
  let sizeBytes = 0;
  try {
    sizeBytes = new Blob([JSON.stringify(payload)]).size;
  } catch {
    sizeBytes = 0;
  }

  const record: SafetySnapshotRecord = {
    id: `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    label,
    createdAt: new Date().toISOString(),
    storeName,
    sizeBytes,
    counts,
    payload,
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const all = (Array.isArray(getAllReq.result) ? getAllReq.result : []) as SafetySnapshotRecord[];
        all.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        if (all.length > MAX_SNAPSHOTS) {
          for (const old of all.slice(MAX_SNAPSHOTS)) {
            store.delete(old.id);
          }
        }
      };
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteSafetySnapshot(id: string): Promise<void> {
  const db = await openSnapshotDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
