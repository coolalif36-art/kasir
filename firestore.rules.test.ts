/**
 * KasirNusa Firestore Security Rules Verification Suite (Phase 0 Dirty Dozen)
 * Run against Firebase Emulator Suite when testing locally with @firebase/rules-unit-testing.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  actor: 'cashier' | 'outsider' | 'unverified_spoof' | 'manager';
  operation: 'get' | 'list' | 'create' | 'update';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Shadow Field Injection on Product Create',
    actor: 'manager',
    operation: 'create',
    path: 'stores/storeA/products/prod_shadow',
    payload: {
      storeId: 'storeA',
      ownerId: 'ownerA',
      sku: 'SKU-001',
      barcode: '8991001',
      name: 'Kopi Arabika',
      category: 'Minuman',
      unit: 'pcs',
      costPrice: 12000,
      priceRetail: 25000,
      priceMember: 23000,
      priceGold: 21000,
      priceWholesale: 19000,
      wholesaleMinQty: 5,
      stock: 50,
      minStock: 10,
      active: true,
      isFeatured: true, // Ghost field
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Self-Assigned Owner Role Escalation',
    actor: 'cashier',
    operation: 'update',
    path: 'stores/storeA/staff/cashierA',
    payload: { role: 'owner' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cashier Cost-Price Tampering',
    actor: 'cashier',
    operation: 'update',
    path: 'stores/storeA/products/prod_1',
    payload: { costPrice: 1, priceRetail: 100 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Unverified Email Spoofing',
    actor: 'unverified_spoof',
    operation: 'get',
    path: 'stores/storeA',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'PII Blanket Read on Member Contact',
    actor: 'cashier',
    operation: 'get',
    path: 'stores/storeA/members/mbr_1/private/contact',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'PII Blanket Read on User Private Info',
    actor: 'outsider',
    operation: 'get',
    path: 'users/ownerA/private/info',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'ID Poisoning Attack',
    actor: 'manager',
    operation: 'create',
    path: `stores/storeA/products/${'x'.repeat(200)}`,
    payload: { name: 'Poisoned ID' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Client Timestamp Forgery',
    actor: 'cashier',
    operation: 'create',
    path: 'stores/storeA/transactions/tx_forged',
    payload: { createdAt: '2020-01-01T00:00:00.000Z', status: 'completed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Terminal State Violation (Un-Voiding)',
    actor: 'manager',
    operation: 'update',
    path: 'stores/storeA/transactions/tx_voided',
    payload: { status: 'completed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Orphaned Transaction Item',
    actor: 'cashier',
    operation: 'create',
    path: 'stores/storeA/transactions/tx_nonexistent/items/item_1',
    payload: { transactionId: 'tx_nonexistent', productId: 'prod_1', qty: 1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Identity Spoofing on Transaction',
    actor: 'cashier',
    operation: 'create',
    path: 'stores/storeA/transactions/tx_spoof',
    payload: { cashierId: 'someoneElse', status: 'completed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket Collection Scraping',
    actor: 'outsider',
    operation: 'list',
    path: 'stores/storeA/products',
    expected: 'PERMISSION_DENIED',
  },
];
