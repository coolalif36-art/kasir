-- ============================================================================
-- KasirNusa (Toko Buku & ATK POS) — Skema SQL Lengkap untuk Supabase (PostgreSQL)
-- Jalankan seluruh skrip ini di: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- ============================================================================

create extension if not exists "pgcrypto";

-- Helper trigger otomatis untuk kolom updated_at
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================================
-- 1. PENGATURAN TOKO & SNAPSHOT STATE
-- ============================================================================
create table if not exists public.stores (
  id text primary key default 'kasirnusa_main',
  owner_auth_id uuid references auth.users(id) on delete set null,
  name text not null default 'Toko Buku & ATK KasirNusa',
  address text not null default '',
  phone text not null default '',
  tax_rate numeric(5,2) not null default 11,
  silver_threshold numeric(14,2) not null default 300000,
  gold_threshold numeric(14,2) not null default 1500000,
  platinum_threshold numeric(14,2) not null default 4000000,
  points_per_amount numeric(14,2) not null default 10000,
  seeded_demo boolean not null default false,
  receipt_settings jsonb not null default '{}'::jsonb,
  label_templates jsonb not null default '[]'::jsonb,
  active_label_template_id text,
  role_permissions jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_stores_updated_at
before update on public.stores
for each row execute function public.set_updated_at();

-- Tabel snapshot JSONB (opsional, untuk sinkronisasi cepat seluruh state aplikasi)
create table if not exists public.store_states (
  id text primary key default 'kasirnusa_main',
  store_id text not null references public.stores(id) on delete cascade,
  owner_auth_id uuid references auth.users(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 2. CABANG TOKO
-- ============================================================================
create table if not exists public.branches (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  code text not null,
  name text not null,
  address text not null default '',
  phone text not null default '',
  notes text not null default '',
  is_main boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, code)
);

create trigger trg_branches_updated_at
before update on public.branches
for each row execute function public.set_updated_at();

-- ============================================================================
-- 3. PENGGUNA / STAF & HAK AKSES
-- ============================================================================
create table if not exists public.app_users (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  auth_user_id uuid unique references auth.users(id) on delete set null,
  username text not null,
  email text,
  display_name text not null,
  role text not null check (role in ('owner', 'manager', 'cashier', 'warehouse')),
  branch_id text references public.branches(id) on delete set null,
  branch_name text,
  password_hash text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, username)
);

create trigger trg_app_users_updated_at
before update on public.app_users
for each row execute function public.set_updated_at();

-- ============================================================================
-- 4. MASTER KATEGORI, SATUAN & DISTRIBUTOR
-- ============================================================================
create table if not exists public.categories (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  code text not null,
  name text not null,
  description text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, code)
);

create trigger trg_categories_updated_at
before update on public.categories
for each row execute function public.set_updated_at();

create table if not exists public.units (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  code text not null,
  name text not null,
  conversion_note text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, code)
);

create trigger trg_units_updated_at
before update on public.units
for each row execute function public.set_updated_at();

create table if not exists public.distributors (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  code text not null,
  name text not null,
  contact_person text not null default '',
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  supply_category text not null default '',
  payment_terms text not null default '',
  notes text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, code)
);

create trigger trg_distributors_updated_at
before update on public.distributors
for each row execute function public.set_updated_at();

-- ============================================================================
-- 5. MASTER PRODUK (BUKU & ATK) + STOK PER CABANG
-- ============================================================================
create table if not exists public.products (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  sku text not null,
  barcode text not null default '',
  name text not null,
  product_type text not null default 'atk' check (product_type in ('book', 'atk')),
  category text not null,
  publisher_brand text not null default '',
  author_variant text not null default '',
  shelf_location text not null default '',
  unit text not null default 'pcs',
  pack_unit text not null default '',
  pack_conversion integer not null default 1,
  distributor_id text references public.distributors(id) on delete set null,
  distributor_name text not null default '',
  cost_price numeric(14,2) not null default 0,
  price_retail numeric(14,2) not null default 0,
  price_member numeric(14,2) not null default 0,
  price_gold numeric(14,2) not null default 0,
  price_wholesale numeric(14,2) not null default 0,
  wholesale_min_qty integer not null default 12,
  stock integer not null default 0,
  min_stock integer not null default 5,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, sku)
);

create index if not exists idx_products_barcode on public.products (store_id, barcode);
create index if not exists idx_products_category on public.products (store_id, category);

create trigger trg_products_updated_at
before update on public.products
for each row execute function public.set_updated_at();

create table if not exists public.product_branch_stocks (
  product_id text not null references public.products(id) on delete cascade,
  branch_id text not null references public.branches(id) on delete cascade,
  stock integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (product_id, branch_id)
);

create trigger trg_product_branch_stocks_updated_at
before update on public.product_branch_stocks
for each row execute function public.set_updated_at();

-- ============================================================================
-- 6. PELANGGAN / MEMBER
-- ============================================================================
create table if not exists public.members (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  member_code text not null,
  name text not null,
  tier text not null default 'regular' check (tier in ('regular', 'silver', 'gold', 'platinum')),
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  notes text not null default '',
  points integer not null default 0,
  total_spent numeric(14,2) not null default 0,
  transaction_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, member_code)
);

create trigger trg_members_updated_at
before update on public.members
for each row execute function public.set_updated_at();

-- ============================================================================
-- 7. SHIFT KASIR & PENGELUARAN / ARUS KAS
-- ============================================================================
create table if not exists public.cashier_shifts (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  shift_number text not null,
  branch_id text references public.branches(id) on delete set null,
  branch_name text not null default '',
  cashier_id text references public.app_users(id) on delete set null,
  cashier_name text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  opening_cash numeric(14,2) not null default 0,
  expected_cash numeric(14,2) not null default 0,
  actual_cash numeric(14,2),
  variance numeric(14,2),
  cash_sales_total numeric(14,2) not null default 0,
  non_cash_sales_total numeric(14,2) not null default 0,
  receivable_cash_total numeric(14,2) not null default 0,
  cash_refund_total numeric(14,2) not null default 0,
  drawer_cash_in_total numeric(14,2) not null default 0,
  drawer_expense_total numeric(14,2) not null default 0,
  non_drawer_expense_total numeric(14,2) not null default 0,
  qris_sales_total numeric(14,2) not null default 0,
  transfer_sales_total numeric(14,2) not null default 0,
  card_sales_total numeric(14,2) not null default 0,
  credit_sales_total numeric(14,2) not null default 0,
  gross_sales_total numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0,
  tax_total numeric(14,2) not null default 0,
  transaction_count integer not null default 0,
  opening_notes text not null default '',
  closing_notes text not null default '',
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (store_id, shift_number)
);

create index if not exists idx_shifts_status_opened on public.cashier_shifts (store_id, status, opened_at desc);

create table if not exists public.cash_movements (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  shift_id text references public.cashier_shifts(id) on delete set null,
  shift_number text,
  branch_id text references public.branches(id) on delete set null,
  branch_name text not null default '',
  type text not null check (type in ('expense', 'cash_in')),
  source text not null check (source in ('drawer', 'bank_transfer', 'petty_cash')),
  category text not null check (
    category in (
      'operasional',
      'konsumsi',
      'transport',
      'belanja_kecil',
      'setor_pusat',
      'tambah_modal',
      'lainnya'
    )
  ),
  amount numeric(14,2) not null default 0,
  description text not null,
  recipient text not null default '',
  actor_id text references public.app_users(id) on delete set null,
  actor_name text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_cash_movements_created on public.cash_movements (store_id, created_at desc);

-- ============================================================================
-- 8. PENJUALAN (POS), ITEM NOTA & CICILAN PIUTANG B2B
-- ============================================================================
create table if not exists public.transactions (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  invoice_number text not null,
  branch_id text references public.branches(id) on delete set null,
  branch_name text not null default '',
  branch_address text not null default '',
  branch_phone text not null default '',
  cashier_id text references public.app_users(id) on delete set null,
  cashier_name text not null,
  member_id text references public.members(id) on delete set null,
  member_name text not null default 'Pembeli Umum',
  member_tier text not null default 'walkin' check (member_tier in ('walkin', 'regular', 'silver', 'gold', 'platinum')),
  price_mode text not null default 'auto' check (price_mode in ('auto', 'retail', 'member', 'gold', 'wholesale')),
  item_count integer not null default 0,
  items_summary text not null default '',
  subtotal numeric(14,2) not null default 0,
  discount_amount numeric(14,2) not null default 0,
  bundle_discount numeric(14,2) not null default 0,
  bundle_names jsonb not null default '[]'::jsonb,
  is_ppn boolean not null default false,
  tax_rate numeric(5,2) not null default 0,
  tax_amount numeric(14,2) not null default 0,
  grand_total numeric(14,2) not null default 0,
  total_cost numeric(14,2) not null default 0,
  gross_profit numeric(14,2) not null default 0,
  payment_method text not null check (payment_method in ('cash', 'qris', 'transfer', 'card', 'credit')),
  payment_status text not null default 'paid' check (payment_status in ('paid', 'partial', 'unpaid')),
  due_date date,
  remaining_balance numeric(14,2) not null default 0,
  amount_paid numeric(14,2) not null default 0,
  change_amount numeric(14,2) not null default 0,
  status text not null default 'completed' check (status in ('completed', 'voided')),
  notes text not null default '',
  edited_at timestamptz,
  edited_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, invoice_number)
);

create index if not exists idx_transactions_date on public.transactions (store_id, created_at desc);
create index if not exists idx_transactions_cashier on public.transactions (store_id, cashier_id, created_at desc);
create index if not exists idx_transactions_payment_status on public.transactions (store_id, payment_status);

create trigger trg_transactions_updated_at
before update on public.transactions
for each row execute function public.set_updated_at();

create table if not exists public.transaction_items (
  id text primary key,
  transaction_id text not null references public.transactions(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  sku text not null,
  product_name text not null,
  category text not null default '',
  product_type text not null default 'atk' check (product_type in ('book', 'atk')),
  unit text not null default 'pcs',
  qty integer not null default 1,
  unit_price numeric(14,2) not null default 0,
  cost_price numeric(14,2) not null default 0,
  applied_tier text not null default 'retail' check (applied_tier in ('retail', 'member', 'gold', 'wholesale')),
  line_total numeric(14,2) not null default 0
);

create index if not exists idx_transaction_items_tx on public.transaction_items (transaction_id);

create table if not exists public.receivable_payments (
  id text primary key,
  transaction_id text not null references public.transactions(id) on delete cascade,
  receipt_number text not null,
  amount numeric(14,2) not null default 0,
  payment_method text not null check (payment_method in ('cash', 'qris', 'transfer', 'card')),
  paid_at timestamptz not null default now(),
  actor_id text references public.app_users(id) on delete set null,
  actor_name text not null,
  note text not null default ''
);

-- ============================================================================
-- 9. PEMBELIAN DISTRIBUTOR (PO / RESTOK)
-- ============================================================================
create table if not exists public.purchases (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  invoice_number text not null,
  branch_id text references public.branches(id) on delete set null,
  branch_name text not null default '',
  distributor_id text references public.distributors(id) on delete set null,
  distributor_name text not null,
  subtotal numeric(14,2) not null default 0,
  discount_amount numeric(14,2) not null default 0,
  total_amount numeric(14,2) not null default 0,
  payment_method text not null default 'cash' check (payment_method in ('cash', 'transfer', 'credit')),
  payment_status text not null default 'paid' check (payment_status in ('paid', 'unpaid')),
  due_date date,
  paid_at timestamptz,
  notes text not null default '',
  actor_id text references public.app_users(id) on delete set null,
  actor_name text not null,
  created_at timestamptz not null default now(),
  unique (store_id, invoice_number)
);

create table if not exists public.purchase_items (
  id bigserial primary key,
  purchase_id text not null references public.purchases(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  sku text not null,
  product_name text not null,
  unit text not null default 'pcs',
  qty integer not null default 1,
  unit_cost numeric(14,2) not null default 0,
  line_total numeric(14,2) not null default 0
);

-- ============================================================================
-- 10. STOK OPNAME & LOG PERGERAKAN STOK
-- ============================================================================
create table if not exists public.stock_opnames (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  opname_number text not null,
  branch_id text references public.branches(id) on delete set null,
  branch_name text not null default '',
  location text not null default '',
  category_filter text not null default '',
  notes text not null default '',
  total_checked integer not null default 0,
  matched_count integer not null default 0,
  surplus_count integer not null default 0,
  shortage_count integer not null default 0,
  total_diff_qty integer not null default 0,
  total_diff_value numeric(14,2) not null default 0,
  actor_id text references public.app_users(id) on delete set null,
  actor_name text not null,
  created_at timestamptz not null default now(),
  unique (store_id, opname_number)
);

create table if not exists public.stock_opname_items (
  id bigserial primary key,
  opname_id text not null references public.stock_opnames(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  sku text not null,
  product_name text not null,
  category text not null default '',
  unit text not null default 'pcs',
  system_stock integer not null default 0,
  physical_stock integer not null default 0,
  diff_qty integer not null default 0,
  cost_price numeric(14,2) not null default 0,
  diff_value numeric(14,2) not null default 0,
  note text not null default ''
);

create table if not exists public.stock_logs (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  branch_id text references public.branches(id) on delete set null,
  branch_name text not null default '',
  product_id text references public.products(id) on delete set null,
  product_name text not null,
  type text not null check (
    type in (
      'sale',
      'restock',
      'adjustment',
      'void_return',
      'sales_return',
      'distributor_return',
      'import',
      'transfer_out',
      'transfer_in'
    )
  ),
  quantity_change integer not null,
  stock_before integer not null default 0,
  stock_after integer not null default 0,
  reason text not null default '',
  reference_id text not null default '',
  actor_id text references public.app_users(id) on delete set null,
  actor_name text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_stock_logs_created on public.stock_logs (store_id, created_at desc);

-- ============================================================================
-- 11. RETUR PENJUALAN & TUKAR BARANG + RETUR DISTRIBUTOR
-- ============================================================================
create table if not exists public.sales_returns (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  return_number text not null,
  branch_id text references public.branches(id) on delete set null,
  branch_name text not null default '',
  transaction_id text references public.transactions(id) on delete set null,
  invoice_number text not null,
  member_name text not null default 'Pembeli Umum',
  return_type text not null check (return_type in ('refund', 'exchange')),
  refund_method text not null check (refund_method in ('cash', 'qris', 'transfer', 'store_credit')),
  return_total numeric(14,2) not null default 0,
  exchange_total numeric(14,2) not null default 0,
  net_refund numeric(14,2) not null default 0,
  reason text not null default '',
  actor_id text references public.app_users(id) on delete set null,
  actor_name text not null,
  created_at timestamptz not null default now(),
  unique (store_id, return_number)
);

create table if not exists public.sales_return_items (
  id bigserial primary key,
  sales_return_id text not null references public.sales_returns(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  sku text not null,
  product_name text not null,
  unit text not null default 'pcs',
  qty integer not null default 1,
  unit_price numeric(14,2) not null default 0,
  line_total numeric(14,2) not null default 0,
  condition text not null check (condition in ('good', 'damaged'))
);

create table if not exists public.sales_exchange_items (
  id bigserial primary key,
  sales_return_id text not null references public.sales_returns(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  sku text not null,
  product_name text not null,
  unit text not null default 'pcs',
  qty integer not null default 1,
  unit_price numeric(14,2) not null default 0,
  line_total numeric(14,2) not null default 0
);

create table if not exists public.distributor_returns (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  return_number text not null,
  branch_id text references public.branches(id) on delete set null,
  branch_name text not null default '',
  distributor_id text references public.distributors(id) on delete set null,
  distributor_name text not null,
  purchase_invoice text not null default '',
  total_amount numeric(14,2) not null default 0,
  settlement text not null check (settlement in ('credit_note', 'cash_refund', 'replacement')),
  notes text not null default '',
  actor_id text references public.app_users(id) on delete set null,
  actor_name text not null,
  created_at timestamptz not null default now(),
  unique (store_id, return_number)
);

create table if not exists public.distributor_return_items (
  id bigserial primary key,
  distributor_return_id text not null references public.distributor_returns(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  sku text not null,
  product_name text not null,
  unit text not null default 'pcs',
  qty integer not null default 1,
  unit_cost numeric(14,2) not null default 0,
  line_total numeric(14,2) not null default 0,
  condition text not null check (condition in ('damaged', 'expired', 'wrong_item', 'overstock'))
);

-- ============================================================================
-- 12. PAKET BUNDLING & PROMO
-- ============================================================================
create table if not exists public.bundles (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  code text not null,
  barcode text not null default '',
  name text not null,
  description text not null default '',
  category text not null check (category in ('sekolah', 'atk', 'buku', 'musiman')),
  normal_total numeric(14,2) not null default 0,
  bundle_price numeric(14,2) not null default 0,
  start_date date,
  end_date date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (store_id, code)
);

create trigger trg_bundles_updated_at
before update on public.bundles
for each row execute function public.set_updated_at();

create table if not exists public.bundle_items (
  id bigserial primary key,
  bundle_id text not null references public.bundles(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  sku text not null,
  product_name text not null,
  unit text not null default 'pcs',
  qty integer not null default 1
);

-- ============================================================================
-- 13. LOG AUDIT AKTIVITAS
-- ============================================================================
create table if not exists public.audit_logs (
  id text primary key,
  store_id text not null references public.stores(id) on delete cascade,
  module text not null check (
    module in ('pos', 'sales', 'shift', 'receivable', 'return', 'bundle', 'inventory', 'users', 'system')
  ),
  action text not null,
  summary text not null,
  target_id text,
  branch_id text references public.branches(id) on delete set null,
  branch_name text,
  actor_id text references public.app_users(id) on delete set null,
  actor_name text not null,
  actor_role text not null check (actor_role in ('owner', 'manager', 'cashier', 'warehouse')),
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_created on public.audit_logs (store_id, created_at desc);

-- ============================================================================
-- 14. DATA AWAL DEFAULT (TOKO, CABANG PUSAT, KATEGORI & SATUAN)
-- ============================================================================
insert into public.stores (id, name, address, phone, tax_rate)
values ('kasirnusa_main', 'Toko Buku & ATK KasirNusa', 'Jl. Pendidikan Raya No. 24, Bandung', '022-5550192', 11)
on conflict (id) do nothing;

insert into public.branches (id, store_id, code, name, address, phone, is_main, active)
values ('br_pusat', 'kasirnusa_main', 'PST', 'Toko Pusat', 'Jl. Pendidikan Raya No. 24, Bandung', '022-5550192', true, true)
on conflict (id) do nothing;

insert into public.categories (id, store_id, code, name, description) values
  ('cat_pelajaran', 'kasirnusa_main', 'KAT-001', 'Buku Pelajaran & Sekolah', 'Buku paket SD/SMP/SMA, LKS, dan buku ujian'),
  ('cat_novel', 'kasirnusa_main', 'KAT-002', 'Novel & Fiksi', 'Novel lokal, terjemahan, dan sastra populer'),
  ('cat_anak', 'kasirnusa_main', 'KAT-003', 'Buku Anak & Referensi', 'Komik edukasi, kamus, dan ensiklopedia'),
  ('cat_tulis', 'kasirnusa_main', 'KAT-004', 'Alat Tulis & Pulpen', 'Pulpen, pensil 2B, spidol, penghapus, dan correction tape'),
  ('cat_kertas', 'kasirnusa_main', 'KAT-005', 'Kertas, Buku Tulis & Map', 'Kertas HVS, buku tulis SiDU, binder, dan map snelhecter'),
  ('cat_kantor', 'kasirnusa_main', 'KAT-006', 'Perlengkapan Kantor & Filing', 'Stapler, binder clip, ordner, lakban, dan kalkulator'),
  ('cat_seni', 'kasirnusa_main', 'KAT-007', 'Perlengkapan Gambar & Seni', 'Pensil warna, krayon, buku gambar, dan kuas cat air')
on conflict (id) do nothing;

insert into public.units (id, store_id, code, name, conversion_note) values
  ('unt_pcs', 'kasirnusa_main', 'PCS', 'pcs', 'Satuan eceran / buah'),
  ('unt_eks', 'kasirnusa_main', 'EKS', 'eksemplar', 'Satuan buku per jilid / eksemplar'),
  ('unt_pak', 'kasirnusa_main', 'PAK', 'pak', '1 pak (umumnya isi 10 buku tulis / 12 map)'),
  ('unt_lsn', 'kasirnusa_main', 'LSN', 'lusin', '1 lusin = 12 pcs'),
  ('unt_box', 'kasirnusa_main', 'BOX', 'box', '1 box pulpen / clip (umumnya isi 12 pcs)'),
  ('unt_rim', 'kasirnusa_main', 'RIM', 'rim', '1 rim = 500 lembar kertas HVS')
on conflict (id) do nothing;

-- ============================================================================
-- 15. KEAMANAN ROW LEVEL SECURITY (RLS) SUPABASE
-- Catatan: Akses dari backend server menggunakan service_role / postgres user
-- otomatis melewati RLS; kebijakan di bawah melindungi akses publik/anon key.
-- ============================================================================
alter table public.stores enable row level security;
alter table public.store_states enable row level security;
alter table public.branches enable row level security;
alter table public.app_users enable row level security;
alter table public.categories enable row level security;
alter table public.units enable row level security;
alter table public.distributors enable row level security;
alter table public.products enable row level security;
alter table public.product_branch_stocks enable row level security;
alter table public.members enable row level security;
alter table public.cashier_shifts enable row level security;
alter table public.cash_movements enable row level security;
alter table public.transactions enable row level security;
alter table public.transaction_items enable row level security;
alter table public.receivable_payments enable row level security;
alter table public.purchases enable row level security;
alter table public.purchase_items enable row level security;
alter table public.stock_opnames enable row level security;
alter table public.stock_opname_items enable row level security;
alter table public.stock_logs enable row level security;
alter table public.sales_returns enable row level security;
alter table public.sales_return_items enable row level security;
alter table public.sales_exchange_items enable row level security;
alter table public.distributor_returns enable row level security;
alter table public.distributor_return_items enable row level security;
alter table public.bundles enable row level security;
alter table public.bundle_items enable row level security;
alter table public.audit_logs enable row level security;

-- Helper RLS: hanya pengguna Supabase Auth yang terdaftar aktif di app_users toko tersebut
create or replace function public.is_active_store_user(target_store_id text)
returns boolean
language sql
stable
security definer
as $$
  select exists (
    select 1
    from public.app_users u
    where u.store_id = target_store_id
      and u.auth_user_id = auth.uid()
      and u.active = true
  ) or exists (
    select 1
    from public.stores s
    where s.id = target_store_id
      and s.owner_auth_id = auth.uid()
  );
$$;

drop policy if exists "store_member_access" on public.stores;
create policy "store_member_access" on public.stores
  for all to authenticated
  using (owner_auth_id is null or owner_auth_id = auth.uid() or public.is_active_store_user(id))
  with check (owner_auth_id = auth.uid() or public.is_active_store_user(id));

drop policy if exists "store_state_member_access" on public.store_states;
create policy "store_state_member_access" on public.store_states
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "branches_member_access" on public.branches;
create policy "branches_member_access" on public.branches
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "categories_member_access" on public.categories;
create policy "categories_member_access" on public.categories
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "units_member_access" on public.units;
create policy "units_member_access" on public.units
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "distributors_member_access" on public.distributors;
create policy "distributors_member_access" on public.distributors
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "products_member_access" on public.products;
create policy "products_member_access" on public.products
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "members_member_access" on public.members;
create policy "members_member_access" on public.members
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "shifts_member_access" on public.cashier_shifts;
create policy "shifts_member_access" on public.cashier_shifts
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "cash_movements_member_access" on public.cash_movements;
create policy "cash_movements_member_access" on public.cash_movements
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "transactions_member_access" on public.transactions;
create policy "transactions_member_access" on public.transactions
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "purchases_member_access" on public.purchases;
create policy "purchases_member_access" on public.purchases
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "opnames_member_access" on public.stock_opnames;
create policy "opnames_member_access" on public.stock_opnames
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "stock_logs_member_access" on public.stock_logs;
create policy "stock_logs_member_access" on public.stock_logs
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "sales_returns_member_access" on public.sales_returns;
create policy "sales_returns_member_access" on public.sales_returns
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "distributor_returns_member_access" on public.distributor_returns;
create policy "distributor_returns_member_access" on public.distributor_returns
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "bundles_member_access" on public.bundles;
create policy "bundles_member_access" on public.bundles
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "audit_logs_member_access" on public.audit_logs;
create policy "audit_logs_member_access" on public.audit_logs
  for all to authenticated
  using (public.is_active_store_user(store_id))
  with check (public.is_active_store_user(store_id));

drop policy if exists "app_users_member_access" on public.app_users;
create policy "app_users_member_access" on public.app_users
  for all to authenticated
  using (auth_user_id = auth.uid() or public.is_active_store_user(store_id))
  with check (auth_user_id = auth.uid() or public.is_active_store_user(store_id));

drop policy if exists "product_branch_stocks_access" on public.product_branch_stocks;
create policy "product_branch_stocks_access" on public.product_branch_stocks
  for all to authenticated
  using (exists (select 1 from public.products p where p.id = product_id and public.is_active_store_user(p.store_id)))
  with check (exists (select 1 from public.products p where p.id = product_id and public.is_active_store_user(p.store_id)));

drop policy if exists "transaction_items_access" on public.transaction_items;
create policy "transaction_items_access" on public.transaction_items
  for all to authenticated
  using (exists (select 1 from public.transactions t where t.id = transaction_id and public.is_active_store_user(t.store_id)))
  with check (exists (select 1 from public.transactions t where t.id = transaction_id and public.is_active_store_user(t.store_id)));

drop policy if exists "receivable_payments_access" on public.receivable_payments;
create policy "receivable_payments_access" on public.receivable_payments
  for all to authenticated
  using (exists (select 1 from public.transactions t where t.id = transaction_id and public.is_active_store_user(t.store_id)))
  with check (exists (select 1 from public.transactions t where t.id = transaction_id and public.is_active_store_user(t.store_id)));

drop policy if exists "purchase_items_access" on public.purchase_items;
create policy "purchase_items_access" on public.purchase_items
  for all to authenticated
  using (exists (select 1 from public.purchases p where p.id = purchase_id and public.is_active_store_user(p.store_id)))
  with check (exists (select 1 from public.purchases p where p.id = purchase_id and public.is_active_store_user(p.store_id)));

drop policy if exists "stock_opname_items_access" on public.stock_opname_items;
create policy "stock_opname_items_access" on public.stock_opname_items
  for all to authenticated
  using (exists (select 1 from public.stock_opnames o where o.id = opname_id and public.is_active_store_user(o.store_id)))
  with check (exists (select 1 from public.stock_opnames o where o.id = opname_id and public.is_active_store_user(o.store_id)));

drop policy if exists "sales_return_items_access" on public.sales_return_items;
create policy "sales_return_items_access" on public.sales_return_items
  for all to authenticated
  using (exists (select 1 from public.sales_returns r where r.id = sales_return_id and public.is_active_store_user(r.store_id)))
  with check (exists (select 1 from public.sales_returns r where r.id = sales_return_id and public.is_active_store_user(r.store_id)));

drop policy if exists "sales_exchange_items_access" on public.sales_exchange_items;
create policy "sales_exchange_items_access" on public.sales_exchange_items
  for all to authenticated
  using (exists (select 1 from public.sales_returns r where r.id = sales_return_id and public.is_active_store_user(r.store_id)))
  with check (exists (select 1 from public.sales_returns r where r.id = sales_return_id and public.is_active_store_user(r.store_id)));

drop policy if exists "distributor_return_items_access" on public.distributor_return_items;
create policy "distributor_return_items_access" on public.distributor_return_items
  for all to authenticated
  using (exists (select 1 from public.distributor_returns r where r.id = distributor_return_id and public.is_active_store_user(r.store_id)))
  with check (exists (select 1 from public.distributor_returns r where r.id = distributor_return_id and public.is_active_store_user(r.store_id)));

drop policy if exists "bundle_items_access" on public.bundle_items;
create policy "bundle_items_access" on public.bundle_items
  for all to authenticated
  using (exists (select 1 from public.bundles b where b.id = bundle_id and public.is_active_store_user(b.store_id)))
  with check (exists (select 1 from public.bundles b where b.id = bundle_id and public.is_active_store_user(b.store_id)));

-- ============================================================================
-- 16. SUPABASE STORAGE BUCKET (UPLOAD BACKUP JSON, EXCEL IMPORT & LAMPIRAN)
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'kasirnusa-files',
  'kasirnusa-files',
  false,
  10485760,
  array[
    'application/json',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp'
  ]
)
on conflict (id) do nothing;

drop policy if exists "kasirnusa_files_read" on storage.objects;
create policy "kasirnusa_files_read" on storage.objects
  for select to authenticated
  using (bucket_id = 'kasirnusa-files' and public.is_active_store_user('kasirnusa_main'));

drop policy if exists "kasirnusa_files_insert" on storage.objects;
create policy "kasirnusa_files_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'kasirnusa-files' and public.is_active_store_user('kasirnusa_main'));

drop policy if exists "kasirnusa_files_update" on storage.objects;
create policy "kasirnusa_files_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'kasirnusa-files' and public.is_active_store_user('kasirnusa_main'));

drop policy if exists "kasirnusa_files_delete" on storage.objects;
create policy "kasirnusa_files_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'kasirnusa-files' and public.is_active_store_user('kasirnusa_main'));

-- ============================================================================
-- 17. FUNGSI RPC POSTGRESQL UNTUK FRONTEND STATIS (VERCEL TANPA EXPRESS)
-- Mengamankan status toko, login staf/kasir (bcrypt pgcrypto), dan sesi staf
-- tanpa mengekspos password_hash ke browser.
-- ============================================================================
create table if not exists public.staff_sessions (
  token text primary key,
  store_id text not null references public.stores(id) on delete cascade default 'kasirnusa_main',
  user_id text not null references public.app_users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.staff_sessions enable row level security;

-- 17.1 Cek status publik toko (apakah sudah ada pemilik terdaftar + nama toko)
create or replace function public.kasirnusa_get_store_status()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_store_name text;
  v_user_count integer;
begin
  select s.name into v_store_name
  from public.stores s
  where s.id = 'kasirnusa_main'
  limit 1;

  select count(*) into v_user_count
  from public.app_users u
  where u.store_id = 'kasirnusa_main' and u.active = true;

  return jsonb_build_object(
    'needsSetup', (coalesce(v_user_count, 0) = 0),
    'storeName', coalesce(v_store_name, 'Toko Buku & ATK KasirNusa')
  );
end;
$$;

grant execute on function public.kasirnusa_get_store_status() to anon, authenticated;

-- 17.1b Daftar Pemilik Toko pertama kali via Username & Kata Sandi (tanpa email, atomic one-time lock)
create or replace function public.kasirnusa_register_owner(
  p_store_name text,
  p_display_name text,
  p_username text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_store_name text;
  v_display_name text;
  v_username text;
  v_user_id text;
  v_token text;
begin
  -- Kunci transaksi atomik agar pendaftaran pemilik pertama tidak bisa diperebutkan (race condition)
  perform pg_advisory_xact_lock(hashtext('kasirnusa_owner_setup_kasirnusa_main'));

  if exists (
    select 1 from public.app_users
    where store_id = 'kasirnusa_main' and active = true
  ) then
    raise exception 'Akun Pemilik untuk toko ini sudah terdaftar. Silakan masuk menggunakan username dan kata sandi Anda.';
  end if;

  v_store_name := left(trim(coalesce(p_store_name, '')), 100);
  v_display_name := left(trim(coalesce(p_display_name, '')), 100);
  v_username := left(lower(regexp_replace(trim(coalesce(p_username, '')), '[^a-z0-9_.-]', '', 'g')), 40);

  if length(v_store_name) < 2 then
    raise exception 'Nama toko minimal 2 karakter.';
  end if;
  if length(v_display_name) < 2 then
    raise exception 'Nama lengkap pemilik minimal 2 karakter.';
  end if;
  if length(v_username) < 3 then
    raise exception 'Username minimal 3 karakter (huruf, angka, titik, garis bawah, atau strip).';
  end if;
  if p_password is null or length(p_password) < 6 or length(p_password) > 128 then
    raise exception 'Kata sandi minimal 6 karakter.';
  end if;

  insert into public.stores (id, name, address, phone, updated_at)
  values ('kasirnusa_main', v_store_name, 'Jl. Pendidikan Raya No. 24, Bandung', '022-5550192', now())
  on conflict (id) do update
  set name = excluded.name,
      updated_at = now();

  v_user_id := 'usr_owner_' || encode(gen_random_bytes(6), 'hex');

  insert into public.app_users (
    id, store_id, username, display_name, role, branch_id, branch_name, password_hash, active, created_at, updated_at
  ) values (
    v_user_id,
    'kasirnusa_main',
    v_username,
    v_display_name,
    'owner',
    null,
    'Semua Cabang',
    crypt(p_password, gen_salt('bf', 10)),
    true,
    now(),
    now()
  );

  delete from public.staff_sessions where expires_at <= now();
  v_token := encode(gen_random_bytes(32), 'hex');

  insert into public.staff_sessions (token, store_id, user_id, expires_at)
  values (v_token, 'kasirnusa_main', v_user_id, now() + interval '12 hours');

  return jsonb_build_object(
    'token', v_token,
    'userId', v_user_id,
    'username', v_username,
    'displayName', v_display_name,
    'role', 'owner',
    'branchId', '',
    'branchName', 'Semua Cabang'
  );
end;
$$;

grant execute on function public.kasirnusa_register_owner(text, text, text, text) to anon, authenticated;

-- 17.2 Set password staf secara aman di database (bcrypt pgcrypto)
create or replace function public.kasirnusa_set_user_password(
  p_user_id text,
  p_password text,
  p_staff_token text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_allowed boolean := false;
begin
  if p_password is null or length(p_password) < 6 or length(p_password) > 128 then
    raise exception 'Kata sandi minimal 6 karakter.';
  end if;

  -- Cek hak akses: pengguna Supabase Auth aktif (owner/manager) ATAU sesi owner/manager
  if auth.uid() is not null then
    select exists (
      select 1 from public.stores s
      where s.id = 'kasirnusa_main' and s.owner_auth_id = auth.uid()
    ) or exists (
      select 1 from public.app_users u
      where u.store_id = 'kasirnusa_main'
        and u.auth_user_id = auth.uid()
        and u.active = true
        and u.role in ('owner', 'manager')
    ) into v_allowed;
  elsif p_staff_token is not null and length(trim(p_staff_token)) > 0 then
    select exists (
      select 1
      from public.staff_sessions ss
      join public.app_users u on u.id = ss.user_id
      where ss.token = p_staff_token
        and ss.expires_at > now()
        and u.active = true
        and u.role in ('owner', 'manager')
    ) into v_allowed;
  end if;

  if not v_allowed then
    raise exception 'Anda tidak memiliki hak akses untuk mengubah kata sandi pengguna.';
  end if;

  update public.app_users
  set password_hash = crypt(p_password, gen_salt('bf', 10)),
      updated_at = now()
  where id = p_user_id and store_id = 'kasirnusa_main';

  return true;
end;
$$;

grant execute on function public.kasirnusa_set_user_password(text, text, text) to anon, authenticated;

-- 17.3 Login Pemilik & Staf / Kasir via Username & Kata Sandi (verifikasi hash bcrypt di Postgres)
create or replace function public.kasirnusa_staff_login(
  p_username text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.app_users%rowtype;
  v_token text;
begin
  select * into v_user
  from public.app_users
  where store_id = 'kasirnusa_main'
    and lower(username) = lower(trim(coalesce(p_username, '')))
  limit 1;

  if not found or v_user.password_hash is null or v_user.password_hash = '' then
    raise exception 'Username atau kata sandi tidak valid.';
  end if;

  if not v_user.active then
    raise exception 'Akun Anda sedang dinonaktifkan oleh Pemilik Toko.';
  end if;

  if crypt(coalesce(p_password, ''), v_user.password_hash) <> v_user.password_hash then
    raise exception 'Username atau kata sandi tidak valid.';
  end if;

  -- Bersihkan sesi kedaluwarsa & buat token sesi baru (berlaku 12 jam)
  delete from public.staff_sessions where expires_at <= now();
  v_token := encode(gen_random_bytes(32), 'hex');

  insert into public.staff_sessions (token, store_id, user_id, expires_at)
  values (v_token, 'kasirnusa_main', v_user.id, now() + interval '12 hours');

  return jsonb_build_object(
    'token', v_token,
    'userId', v_user.id,
    'username', v_user.username,
    'displayName', v_user.display_name,
    'role', v_user.role,
    'branchId', coalesce(v_user.branch_id, ''),
    'branchName', coalesce(v_user.branch_name, 'Semua Cabang')
  );
end;
$$;

grant execute on function public.kasirnusa_staff_login(text, text) to anon, authenticated;

-- 17.4 Logout Sesi (hapus token sesi)
create or replace function public.kasirnusa_staff_logout(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from public.staff_sessions where token = p_token;
  return true;
end;
$$;

grant execute on function public.kasirnusa_staff_logout(text) to anon, authenticated;

-- 17.5 Muat State Toko untuk Sesi Terverifikasi
create or replace function public.kasirnusa_staff_load_state(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id text;
  v_payload jsonb;
begin
  select ss.user_id into v_user_id
  from public.staff_sessions ss
  join public.app_users u on u.id = ss.user_id
  where ss.token = p_token
    and ss.expires_at > now()
    and u.active = true
  limit 1;

  if v_user_id is null then
    raise exception 'Sesi login telah berakhir. Silakan login kembali.';
  end if;

  select st.payload into v_payload
  from public.store_states st
  where st.id = 'kasirnusa_main'
  limit 1;

  return jsonb_build_object(
    'userId', v_user_id,
    'payload', v_payload
  );
end;
$$;

grant execute on function public.kasirnusa_staff_load_state(text) to anon, authenticated;

-- 17.6 Simpan State Toko untuk Sesi Terverifikasi (+ sinkronisasi tabel app_users khusus owner/manager)
create or replace function public.kasirnusa_staff_save_state(
  p_token text,
  p_payload jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id text;
  v_user_role text;
  v_store_name text;
  v_item jsonb;
  v_target_role text;
begin
  select ss.user_id, u.role into v_user_id, v_user_role
  from public.staff_sessions ss
  join public.app_users u on u.id = ss.user_id
  where ss.token = p_token
    and ss.expires_at > now()
    and u.active = true
  limit 1;

  if v_user_id is null then
    raise exception 'Sesi login telah berakhir. Silakan login kembali.';
  end if;

  v_store_name := coalesce(p_payload->'store'->>'name', 'Toko Buku & ATK KasirNusa');

  insert into public.stores (id, name, address, phone, updated_at)
  values (
    'kasirnusa_main',
    v_store_name,
    coalesce(p_payload->'store'->>'address', ''),
    coalesce(p_payload->'store'->>'phone', ''),
    now()
  )
  on conflict (id) do update
  set name = excluded.name,
      address = coalesce(nullif(excluded.address, ''), public.stores.address),
      phone = coalesce(nullif(excluded.phone, ''), public.stores.phone),
      updated_at = now();

  insert into public.store_states (id, store_id, payload, updated_at)
  values ('kasirnusa_main', 'kasirnusa_main', p_payload, now())
  on conflict (id) do update
  set payload = excluded.payload,
      updated_at = now();

  -- Sinkronkan daftar staf ke public.app_users hanya jika pemanggil adalah owner/manager
  -- Tanpa menimpa password_hash yang sudah tersimpan di database
  if v_user_role in ('owner', 'manager') and jsonb_typeof(p_payload->'users') = 'array' then
    for v_item in select * from jsonb_array_elements(p_payload->'users') loop
      v_target_role := coalesce(v_item->>'role', 'cashier');
      if v_target_role not in ('owner', 'manager', 'cashier', 'warehouse') then
        v_target_role := 'cashier';
      end if;
      -- Manajer tidak boleh membuat/mengangkat akun menjadi owner
      if v_user_role = 'manager' and v_target_role = 'owner' then
        continue;
      end if;

      if coalesce(v_item->>'id', '') <> '' and coalesce(v_item->>'username', '') <> '' then
        insert into public.app_users (
          id, store_id, username, email, display_name, role, branch_id, branch_name, active, updated_at
        ) values (
          v_item->>'id',
          'kasirnusa_main',
          lower(trim(v_item->>'username')),
          nullif(trim(coalesce(v_item->>'email', '')), ''),
          coalesce(nullif(trim(coalesce(v_item->>'displayName', '')), ''), v_item->>'username'),
          v_target_role,
          nullif(trim(coalesce(v_item->>'branchId', '')), ''),
          nullif(trim(coalesce(v_item->>'branchName', '')), ''),
          coalesce((v_item->>'active')::boolean, true),
          now()
        )
        on conflict (id) do update
        set username = excluded.username,
            email = excluded.email,
            display_name = excluded.display_name,
            role = excluded.role,
            branch_id = excluded.branch_id,
            branch_name = excluded.branch_name,
            active = excluded.active,
            updated_at = now()
        where (v_user_role = 'owner' or public.app_users.role <> 'owner');
      end if;
    end loop;
  end if;

  return true;
end;
$$;

grant execute on function public.kasirnusa_staff_save_state(text, jsonb) to anon, authenticated;


