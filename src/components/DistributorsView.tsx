import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, FileText, PackagePlus, Plus, Search, Trash2, X } from 'lucide-react';
import {
  Distributor,
  DistributorPurchase,
  Product,
  StoreConfig,
} from '../types/pos';
import { formatDateTime, formatNumber, formatRupiah } from '../lib/pricing';
import {
  bulkDeleteDistributorsApi,
  createDistributorPurchaseApi,
  deleteDistributorApi,
  DistributorPayload,
  saveDistributorApi,
} from '../lib/apiClient';
import { exportDistributorsReportPdf } from '../lib/pdfReports';
import {
  BulkDeleteConfirmModal,
  BulkSelectionBar,
  DEFAULT_PAGE_SIZE,
  TablePagination,
} from './TablePagination';

interface DistributorsViewProps {
  store: StoreConfig;
  operatorName: string;
  distributors: Distributor[];
  purchases: DistributorPurchase[];
  products: Product[];
  canManage: boolean;
  canAdjustStock: boolean;
  canSeeCost: boolean;
  onRefreshState: () => Promise<void>;
}

const EMPTY_FORM: DistributorPayload = {
  code: '',
  name: '',
  contactPerson: '',
  phone: '',
  email: '',
  address: '',
  supplyCategory: '',
  paymentTerms: 'Tunai / COD',
  notes: '',
  active: true,
};

export const DistributorsView: React.FC<DistributorsViewProps> = ({
  store,
  operatorName,
  distributors,
  purchases,
  products,
  canManage,
  canAdjustStock,
  canSeeCost,
  onRefreshState,
}) => {
  const [activeTab, setActiveTab] = useState<'list' | 'purchases'>('list');
  const [search, setSearch] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Distributor | null>(null);
  const [form, setForm] = useState<DistributorPayload>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [purchaseModalOpen, setPurchaseModalOpen] = useState(false);
  const [poDistributorId, setPoDistributorId] = useState('');
  const [poInvoice, setPoInvoice] = useState('');
  const [poNotes, setPoNotes] = useState('');
  const [poUpdateCost, setPoUpdateCost] = useState(true);
  const [poItems, setPoItems] = useState<Array<{ productId: string; qty: number; unitCost: number }>>([]);
  const [savingPo, setSavingPo] = useState(false);
  const [poError, setPoError] = useState<string | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [distPage, setDistPage] = useState(1);
  const [purchasePage, setPurchasePage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const totalPurchaseAmount = useMemo(
    () => purchases.reduce((sum, p) => sum + p.totalAmount, 0),
    [purchases]
  );

  const filteredDistributors = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return distributors;
    return distributors.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.code.toLowerCase().includes(q) ||
        d.contactPerson.toLowerCase().includes(q) ||
        d.supplyCategory.toLowerCase().includes(q)
    );
  }, [distributors, search]);

  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return purchases;
    return purchases.filter(
      (p) =>
        p.invoiceNumber.toLowerCase().includes(q) ||
        p.distributorName.toLowerCase().includes(q) ||
        p.items.some((i) => i.productName.toLowerCase().includes(q))
    );
  }, [purchases, search]);

  useEffect(() => {
    setDistPage(1);
    setPurchasePage(1);
  }, [search]);

  useEffect(() => {
    const validIds = new Set(distributors.map((d) => d.id));
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [distributors]);

  const distTotalPages = Math.max(
    1,
    Math.ceil(filteredDistributors.length / DEFAULT_PAGE_SIZE)
  );
  const safeDistPage = Math.min(distPage, distTotalPages);
  const paginatedDistributors = useMemo(() => {
    const start = (safeDistPage - 1) * DEFAULT_PAGE_SIZE;
    return filteredDistributors.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredDistributors, safeDistPage]);

  const purchaseTotalPages = Math.max(
    1,
    Math.ceil(filteredPurchases.length / DEFAULT_PAGE_SIZE)
  );
  const safePurchasePage = Math.min(purchasePage, purchaseTotalPages);
  const paginatedPurchases = useMemo(() => {
    const start = (safePurchasePage - 1) * DEFAULT_PAGE_SIZE;
    return filteredPurchases.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredPurchases, safePurchasePage]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allOnPageSelected =
    paginatedDistributors.length > 0 &&
    paginatedDistributors.every((d) => selectedSet.has(d.id));
  const someOnPageSelected =
    !allOnPageSelected &&
    paginatedDistributors.some((d) => selectedSet.has(d.id));

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectPage = () => {
    const pageIds = paginatedDistributors.map((d) => d.id);
    if (allOnPageSelected) {
      const pageSet = new Set(pageIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const handleSelectAllFiltered = () => {
    setSelectedIds(filteredDistributors.map((d) => d.id));
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setBulkDeleting(true);
    try {
      await bulkDeleteDistributorsApi(selectedIds);
      setSelectedIds([]);
      setBulkConfirmOpen(false);
      await onRefreshState();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Gagal menghapus distributor terpilih.'
      );
      setBulkConfirmOpen(false);
    } finally {
      setBulkDeleting(false);
    }
  };

  const openCreateModal = () => {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      code: `DST-${String(distributors.length + 1).padStart(3, '0')}`,
    });
    setErrorMsg(null);
    setModalOpen(true);
  };

  const openEditModal = (dist: Distributor) => {
    setEditing(dist);
    setForm({
      code: dist.code,
      name: dist.name,
      contactPerson: dist.contactPerson,
      phone: dist.phone,
      email: dist.email,
      address: dist.address,
      supplyCategory: dist.supplyCategory,
      paymentTerms: dist.paymentTerms,
      notes: dist.notes,
      active: dist.active,
    });
    setErrorMsg(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      await saveDistributorApi(form, editing?.id);
      await onRefreshState();
      setModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan distributor.');
    } finally {
      setSaving(false);
    }
  };

  const openPurchaseModal = (presetDistributorId = '') => {
    const firstDist = presetDistributorId || distributors[0]?.id || '';
    const firstProd = products[0];
    setPoDistributorId(firstDist);
    setPoInvoice(`PO-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(purchases.length + 1).padStart(3, '0')}`);
    setPoNotes('');
    setPoUpdateCost(true);
    setPoItems(
      firstProd ? [{ productId: firstProd.id, qty: 10, unitCost: firstProd.costPrice }] : []
    );
    setPoError(null);
    setPurchaseModalOpen(true);
  };

  const addPoLine = () => {
    if (products.length === 0) return;
    const p = products[0];
    setPoItems((prev) => [...prev, { productId: p.id, qty: 5, unitCost: p.costPrice }]);
  };

  const poTotal = useMemo(
    () => poItems.reduce((sum, item) => sum + item.qty * item.unitCost, 0),
    [poItems]
  );

  const handleSavePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poDistributorId || poItems.length === 0) {
      setPoError('Pilih distributor dan minimal 1 barang pembelian.');
      return;
    }
    setSavingPo(true);
    setPoError(null);
    try {
      await createDistributorPurchaseApi({
        distributorId: poDistributorId,
        invoiceNumber: poInvoice,
        updateCostPrice: poUpdateCost,
        notes: poNotes,
        items: poItems,
      });
      await onRefreshState();
      setPurchaseModalOpen(false);
      setActiveTab('purchases');
    } catch (err) {
      setPoError(err instanceof Error ? err.message : 'Gagal mencatat pembelian distributor.');
    } finally {
      setSavingPo(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Total Distributor Aktif</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
            {formatNumber(distributors.filter((d) => d.active).length)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Dari {distributors.length} pemasok terdaftar</p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Faktur Pembelian Stok</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
            {formatNumber(purchases.length)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Otomatis menambah stok &amp; log mutasi</p>
        </div>
        <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Total Belanja Distributor</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-brand-700 dark:text-brand-500 mt-1">
            {formatRupiah(totalPurchaseAmount)}
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">Akumulasi pembelian stok masuk</p>
        </div>
      </div>

      {/* Main Container */}
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-zinc-200/90 dark:border-zinc-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-lg self-start">
            <button
              type="button"
              onClick={() => setActiveTab('list')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                activeTab === 'list'
                  ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              Daftar Distributor ({distributors.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('purchases')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                activeTab === 'purchases'
                  ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              Riwayat Pembelian Stok ({purchases.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari distributor, PIC, atau faktur..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800 rounded-lg focus:outline-none focus:border-brand-600"
              />
            </div>

            <button
              type="button"
              onClick={() =>
                exportDistributorsReportPdf({
                  store,
                  operatorName,
                  distributors,
                  purchases,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Laporan PDF
            </button>

            {canAdjustStock && distributors.length > 0 && products.length > 0 && (
              <button
                type="button"
                onClick={() => openPurchaseModal()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-zinc-800 dark:text-zinc-200 bg-white dark:bg-[#121620] border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <PackagePlus className="w-3.5 h-3.5 text-brand-700 dark:text-brand-500" />
                Catat Stok Masuk
              </button>
            )}

            {canManage && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Tambah Distributor
              </button>
            )}
          </div>
        </div>

        {activeTab === 'list' ? (
          <>
            {canManage && (
              <BulkSelectionBar
                selectedCount={selectedIds.length}
                totalSelectableCount={filteredDistributors.length}
                allOnPageSelected={allOnPageSelected}
                itemLabel="distributor"
                deleting={bulkDeleting}
                onSelectAllFiltered={handleSelectAllFiltered}
                onClearSelection={() => setSelectedIds([])}
                onRequestDelete={() => setBulkConfirmOpen(true)}
              />
            )}
            <div className="overflow-x-auto">
              {filteredDistributors.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">Belum ada distributor terdaftar</p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Tambahkan data pemasok/supplier untuk melacak asal barang dan mencatat pembelian
                    stok masuk.
                  </p>
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      {canManage && (
                        <th className="py-3 pl-4 pr-2 w-10">
                          <input
                            type="checkbox"
                            aria-label="Pilih semua distributor di halaman ini"
                            checked={allOnPageSelected}
                            ref={(el) => {
                              if (el) el.indeterminate = someOnPageSelected;
                            }}
                            onChange={toggleSelectPage}
                            className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                          />
                        </th>
                      )}
                      <th className="py-3 px-4">Distributor &amp; Kode</th>
                      <th className="py-3 px-3">PIC &amp; Kontak</th>
                      <th className="py-3 px-3">Kategori Suplai</th>
                      <th className="py-3 px-3">Termin Bayar</th>
                      <th className="py-3 px-3 text-right">Produk Terkait</th>
                      {(canManage || canAdjustStock) && <th className="py-3 px-4 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-sm">
                    {paginatedDistributors.map((d) => {
                      const linkedCount = products.filter((p) => p.distributorId === d.id).length;
                      const isSelected = selectedSet.has(d.id);
                      return (
                        <tr
                          key={d.id}
                          className={
                            isSelected
                              ? 'bg-rose-50/50 dark:bg-rose-950/20'
                              : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                          }
                        >
                          {canManage && (
                            <td className="py-3 pl-4 pr-2 w-10">
                              <input
                                type="checkbox"
                                aria-label={`Pilih distributor ${d.name}`}
                                checked={isSelected}
                                onChange={() => toggleSelectOne(d.id)}
                                className="h-4 w-4 rounded border-zinc-300 dark:border-zinc-600 text-brand-700 focus:ring-brand-600 cursor-pointer"
                              />
                            </td>
                          )}
                          <td className="py-3 px-4">
                            <div className="font-medium text-zinc-900 dark:text-zinc-100">{d.name}</div>
                            <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                              <span className="font-mono">{d.code}</span>
                              {d.address && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span>{d.address}</span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-xs">
                            <div className="font-medium text-zinc-800 dark:text-zinc-200">{d.contactPerson || '-'}</div>
                            <div className="text-zinc-500 dark:text-zinc-400 font-mono mt-0.5">{d.phone || '-'}</div>
                          </td>
                          <td className="py-3 px-3 text-xs text-zinc-700 dark:text-zinc-300">{d.supplyCategory || '-'}</td>
                          <td className="py-3 px-3 text-xs text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                            {d.paymentTerms}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                            {linkedCount} SKU
                          </td>
                          {(canManage || canAdjustStock) && (
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                {canAdjustStock && products.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => openPurchaseModal(d.id)}
                                    className="px-2.5 py-1.5 text-xs font-medium text-brand-800 dark:text-brand-200 border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/30 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-md cursor-pointer"
                                  >
                                    Restok
                                  </button>
                                )}
                                {canManage && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => openEditModal(d)}
                                      className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-md cursor-pointer"
                                    >
                                      <Edit3 className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(d.id)}
                                      className="p-1.5 text-zinc-400 dark:text-zinc-500 hover:text-red-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md cursor-pointer"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            <TablePagination
              totalItems={filteredDistributors.length}
              currentPage={safeDistPage}
              pageSize={DEFAULT_PAGE_SIZE}
              itemLabel="distributor"
              onPageChange={setDistPage}
            />
          </>
        ) : (
          <>
            <div className="overflow-x-auto">
              {filteredPurchases.length === 0 ? (
                <div className="p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  Belum ada riwayat pembelian stok dari distributor.
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                      <th className="py-3 px-4">No. Faktur &amp; Waktu</th>
                      <th className="py-3 px-3">Distributor</th>
                      <th className="py-3 px-3">Daftar Barang Masuk</th>
                      <th className="py-3 px-3 text-right">Total Pembelian</th>
                      <th className="py-3 px-4">Dicatat Oleh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-sm">
                    {paginatedPurchases.map((po) => (
                      <tr key={po.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            {po.invoiceNumber}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mt-0.5">
                            {formatDateTime(po.createdAt)}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-medium text-zinc-900 dark:text-zinc-100 text-xs">
                          {po.distributorName}
                        </td>
                        <td className="py-3 px-3 text-xs text-zinc-600 dark:text-zinc-400">
                          {po.items.map((i) => `${i.productName} (+${i.qty})`).join(', ')}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          {formatRupiah(po.totalAmount)}
                        </td>
                        <td className="py-3 px-4 text-xs text-zinc-600 dark:text-zinc-400">{po.actorName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <TablePagination
              totalItems={filteredPurchases.length}
              currentPage={safePurchasePage}
              pageSize={DEFAULT_PAGE_SIZE}
              itemLabel="faktur pembelian"
              onPageChange={setPurchasePage}
            />
          </>
        )}
      </div>

      {/* Add / Edit Distributor Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-lg overflow-hidden my-auto"
          >
            <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                {editing ? 'Ubah Data Distributor' : 'Tambah Distributor Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Kode Distributor *</label>
                  <input
                    required
                    maxLength={32}
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Termin Pembayaran</label>
                  <input
                    maxLength={60}
                    value={form.paymentTerms}
                    onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })}
                    placeholder="Tunai / Tempo 14 Hari"
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Nama Perusahaan / Distributor *</label>
                  <input
                    required
                    maxLength={120}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Nama Kontak (PIC)</label>
                  <input
                    maxLength={100}
                    value={form.contactPerson}
                    onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">No. Telepon / WA</label>
                  <input
                    maxLength={30}
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Email</label>
                  <input
                    type="email"
                    maxLength={160}
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Kategori Suplai</label>
                  <input
                    maxLength={80}
                    value={form.supplyCategory}
                    onChange={(e) => setForm({ ...form, supplyCategory: e.target.value })}
                    placeholder="Sembako / Minuman / Kemasan"
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Alamat Gudang / Kantor</label>
                  <input
                    maxLength={200}
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Catatan</label>
                  <input
                    maxLength={200}
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
              </div>
              {errorMsg && (
                <div className="p-3 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg">
                  {errorMsg}
                </div>
              )}
            </div>
            <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Menyimpan...' : 'Simpan Distributor'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Stock Purchase from Distributor Modal */}
      {purchaseModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSavePurchase}
            className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-2xl overflow-hidden my-auto"
          >
            <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Catat Pembelian &amp; Stok Masuk Distributor
              </h3>
              <button
                type="button"
                onClick={() => setPurchaseModalOpen(false)}
                className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Pilih Distributor *</label>
                  <select
                    required
                    value={poDistributorId}
                    onChange={(e) => setPoDistributorId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  >
                    {distributors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">No. Faktur Pembelian</label>
                  <input
                    required
                    maxLength={40}
                    value={poInvoice}
                    onChange={(e) => setPoInvoice(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-zinc-200/90 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">Daftar Barang Masuk</span>
                  <button
                    type="button"
                    onClick={addPoLine}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 dark:text-brand-500 hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Baris
                  </button>
                </div>

                {poItems.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={line.productId}
                      onChange={(e) => {
                        const prod = products.find((p) => p.id === e.target.value);
                        setPoItems((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? {
                                  ...item,
                                  productId: e.target.value,
                                  unitCost: prod ? prod.costPrice : item.unitCost,
                                }
                              : item
                          )
                        );
                      }}
                      className="col-span-6 px-2.5 py-2 text-xs border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.sku})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={line.qty}
                      onChange={(e) =>
                        setPoItems((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, qty: Math.max(1, Number(e.target.value)) } : item
                          )
                        )
                      }
                      placeholder="Qty"
                      className="col-span-2 px-2.5 py-2 text-xs font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                    />
                    <input
                      type="number"
                      min={0}
                      value={line.unitCost}
                      onChange={(e) =>
                        setPoItems((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, unitCost: Math.max(0, Number(e.target.value)) }
                              : item
                          )
                        )
                      }
                      placeholder="Harga Beli"
                      className="col-span-3 px-2.5 py-2 text-xs font-mono tabular-nums border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => setPoItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1.5 text-zinc-400 dark:text-zinc-500 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              {canSeeCost && (
                <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={poUpdateCost}
                    onChange={(e) => setPoUpdateCost(e.target.checked)}
                    className="rounded border-zinc-300 dark:border-zinc-700 text-brand-700 dark:text-brand-500"
                  />
                  Perbarui HPP (Harga Modal) barang otomatis mengikuti harga beli faktur ini
                </label>
              )}

              <div className="space-y-1">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Catatan Faktur</label>
                <input
                  maxLength={200}
                  value={poNotes}
                  onChange={(e) => setPoNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-zinc-200/90 dark:border-zinc-800 rounded-lg"
                />
              </div>

              <div className="p-3 bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/90 dark:border-zinc-800 rounded-lg flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Total Nilai Faktur</span>
                <span className="text-base font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                  {formatRupiah(poTotal)}
                </span>
              </div>

              {poError && (
                <div className="p-3 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg">
                  {poError}
                </div>
              )}
            </div>

            <div className="px-5 py-4 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setPurchaseModalOpen(false)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingPo}
                className="px-5 py-2 text-sm font-semibold text-white bg-brand-700 hover:bg-brand-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {savingPo ? 'Menyimpan...' : 'Simpan & Tambah Stok'}
              </button>
            </div>
          </form>
        </div>
      )}

      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Hapus Distributor?</h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Data distributor akan dihapus. Produk yang sudah ada tetap tersimpan di katalog.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={async () => {
                  await deleteDistributorApi(confirmDeleteId);
                  await onRefreshState();
                  setConfirmDeleteId(null);
                }}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer"
              >
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
      <BulkDeleteConfirmModal
        open={bulkConfirmOpen}
        count={selectedIds.length}
        itemLabel="distributor"
        description={`Sebanyak ${formatNumber(selectedIds.length)} distributor yang dipilih akan dihapus permanen. Produk yang sudah ada di katalog tetap tersimpan.`}
        deleting={bulkDeleting}
        onCancel={() => setBulkConfirmOpen(false)}
        onConfirm={handleBulkDelete}
      />
    </div>
  );
};
