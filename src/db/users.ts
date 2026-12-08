import { eq } from 'drizzle-orm';
import { sqlDb } from './index.ts';
import { products, stores, storeStates, transactions, users } from './schema.ts';

export const DEFAULT_STORE_ID = 'kasirnusa_main';

export async function getOrCreateFirebaseUser(
  uid: string,
  email: string,
  displayName?: string
) {
  try {
    const safeName = (displayName || email.split('@')[0] || 'Pemilik Toko').slice(0, 100);
    const result = await sqlDb
      .insert(users)
      .values({
        uid,
        email,
        displayName: safeName,
        role: 'owner',
        active: true,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: safeName,
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Failed to upsert Firebase user in PostgreSQL:', error);
    throw new Error('Gagal menyinkronkan akun pengguna ke database.', { cause: error });
  }
}

export async function loadPersistedStoreState(
  storeId: string = DEFAULT_STORE_ID
): Promise<Record<string, unknown> | null> {
  try {
    const rows = await sqlDb
      .select()
      .from(storeStates)
      .where(eq(storeStates.id, storeId))
      .limit(1);

    if (rows.length === 0) {
      return null;
    }
    return rows[0].payload as Record<string, unknown>;
  } catch (error) {
    console.error('Failed to load store state from PostgreSQL:', error);
    throw new Error('Gagal membaca data toko dari database.', { cause: error });
  }
}

export interface StoreMetadataSync {
  name: string;
  address: string;
  phone: string;
  taxRate: number;
}

export async function savePersistedStoreState(
  payload: Record<string, unknown>,
  meta: StoreMetadataSync,
  ownerUid?: string | null,
  storeId: string = DEFAULT_STORE_ID
): Promise<void> {
  try {
    const now = new Date();
    const resolvedOwnerUid = ownerUid && ownerUid.trim() ? ownerUid.trim() : null;

    await sqlDb
      .insert(stores)
      .values({
        id: storeId,
        ownerUid: resolvedOwnerUid,
        name: (meta.name || 'Toko Buku & ATK KasirNusa').slice(0, 120),
        address: (meta.address || '').slice(0, 250),
        phone: (meta.phone || '').slice(0, 40),
        taxRate: Math.max(0, Math.round(Number(meta.taxRate) || 0)),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: stores.id,
        set: {
          ...(resolvedOwnerUid ? { ownerUid: resolvedOwnerUid } : {}),
          name: (meta.name || 'Toko Buku & ATK KasirNusa').slice(0, 120),
          address: (meta.address || '').slice(0, 250),
          phone: (meta.phone || '').slice(0, 40),
          taxRate: Math.max(0, Math.round(Number(meta.taxRate) || 0)),
          updatedAt: now,
        },
      });

    await sqlDb
      .insert(storeStates)
      .values({
        id: storeId,
        storeId,
        ownerUid: resolvedOwnerUid,
        payload,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: storeStates.id,
        set: {
          ...(resolvedOwnerUid ? { ownerUid: resolvedOwnerUid } : {}),
          payload,
          updatedAt: now,
        },
      });
  } catch (error) {
    console.error('Failed to persist store state to PostgreSQL:', error);
    throw new Error('Gagal menyimpan data toko ke database. Silakan coba lagi.', { cause: error });
  }
}

export async function syncProductSummaryRow(
  storeId: string,
  item: {
    id: string;
    sku: string;
    barcode: string;
    name: string;
    category: string;
    priceRetail: number;
    stock: number;
    active: boolean;
  }
): Promise<void> {
  try {
    const now = new Date();
    await sqlDb
      .insert(products)
      .values({
        id: item.id,
        storeId,
        sku: item.sku,
        barcode: item.barcode || '',
        name: item.name,
        category: item.category,
        priceRetail: Math.max(0, Math.round(Number(item.priceRetail) || 0)),
        stock: Math.max(0, Math.round(Number(item.stock) || 0)),
        active: Boolean(item.active),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: products.id,
        set: {
          sku: item.sku,
          barcode: item.barcode || '',
          name: item.name,
          category: item.category,
          priceRetail: Math.max(0, Math.round(Number(item.priceRetail) || 0)),
          stock: Math.max(0, Math.round(Number(item.stock) || 0)),
          active: Boolean(item.active),
          updatedAt: now,
        },
      });
  } catch (error) {
    console.error('Failed to sync product summary row:', error);
  }
}

export async function syncTransactionSummaryRow(
  storeId: string,
  tx: {
    id: string;
    invoiceNumber: string;
    cashierName: string;
    grandTotal: number;
    paymentMethod: string;
    status: string;
    createdAt?: string;
  }
): Promise<void> {
  try {
    const createdDate = tx.createdAt ? new Date(tx.createdAt) : new Date();
    await sqlDb
      .insert(transactions)
      .values({
        id: tx.id,
        storeId,
        invoiceNumber: tx.invoiceNumber,
        cashierName: tx.cashierName,
        grandTotal: Math.max(0, Math.round(Number(tx.grandTotal) || 0)),
        paymentMethod: tx.paymentMethod,
        status: tx.status,
        createdAt: Number.isNaN(createdDate.getTime()) ? new Date() : createdDate,
      })
      .onConflictDoUpdate({
        target: transactions.id,
        set: {
          grandTotal: Math.max(0, Math.round(Number(tx.grandTotal) || 0)),
          paymentMethod: tx.paymentMethod,
          status: tx.status,
        },
      });
  } catch (error) {
    console.error('Failed to sync transaction summary row:', error);
  }
}
