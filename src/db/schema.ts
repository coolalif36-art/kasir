import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// Authenticated Firebase users linked to Cloud SQL PostgreSQL
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('Pemilik Toko'),
  role: text('role').notNull().default('owner'),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Store metadata table
export const stores = pgTable('stores', {
  id: text('id').primaryKey(),
  ownerUid: text('owner_uid').references(() => users.uid),
  name: text('name').notNull(),
  address: text('address').notNull().default(''),
  phone: text('phone').notNull().default(''),
  taxRate: integer('tax_rate').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Complete POS store operational state persisted durably in PostgreSQL JSONB
export const storeStates = pgTable('store_states', {
  id: text('id').primaryKey(),
  storeId: text('store_id')
    .references(() => stores.id)
    .notNull(),
  ownerUid: text('owner_uid'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Relational products summary table synced from POS catalog
export const products = pgTable('products', {
  id: text('id').primaryKey(),
  storeId: text('store_id')
    .references(() => stores.id)
    .notNull(),
  sku: text('sku').notNull(),
  barcode: text('barcode').notNull().default(''),
  name: text('name').notNull(),
  category: text('category').notNull(),
  priceRetail: integer('price_retail').notNull().default(0),
  stock: integer('stock').notNull().default(0),
  active: boolean('active').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Relational sales transactions summary ledger synced from POS sales
export const transactions = pgTable('transactions', {
  id: text('id').primaryKey(),
  storeId: text('store_id')
    .references(() => stores.id)
    .notNull(),
  invoiceNumber: text('invoice_number').notNull(),
  cashierName: text('cashier_name').notNull(),
  grandTotal: integer('grand_total').notNull().default(0),
  paymentMethod: text('payment_method').notNull(),
  status: text('status').notNull().default('completed'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  stores: many(stores),
}));

export const storesRelations = relations(stores, ({ one, many }) => ({
  owner: one(users, {
    fields: [stores.ownerUid],
    references: [users.uid],
  }),
  states: many(storeStates),
  products: many(products),
  transactions: many(transactions),
}));

export const storeStatesRelations = relations(storeStates, ({ one }) => ({
  store: one(stores, {
    fields: [storeStates.storeId],
    references: [stores.id],
  }),
}));

export const productsRelations = relations(products, ({ one }) => ({
  store: one(stores, {
    fields: [products.storeId],
    references: [stores.id],
  }),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  store: one(stores, {
    fields: [transactions.storeId],
    references: [stores.id],
  }),
}));
