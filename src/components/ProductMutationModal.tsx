import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Calendar,
  FileText,
  History,
  Package,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  BranchRecord,
  Product,
  STOCK_LOG_LABELS,
  StockLogRecord,
  StockLogType,
  StoreConfig,
  getProductBranchStock,
  resolveProductType,
} from '../types/pos';
import { formatDateTime, formatNumber } from '../lib/pricing';
import { exportProductStockCardPdf } from '../lib/pdfReports';
import { DEFAULT_PAGE_SIZE, TablePagination } from './TablePagination';

interface ProductMutationModalProps {
  product: Product;
  stockLogs: StockLogRecord[];
  branches: BranchRecord[];
  activeBranch: BranchRecord;
  isBranchLocked: boolean;
  store: StoreConfig;
  operatorName: string;
  onClose: () => void;
}

const LOG_TYPE_GROUPS: Array<{ key: string; label: string; types?: StockLogType[] }> = [
  { key: 'all', label: 'Semua Jenis' },
  { key: 'sale', label: 'Penjualan / SIPLah', types: ['sale'] },
  { key: 'restock', label: 'Stok Masuk & Import', types: ['restock', 'import'] },
  {
    key: 'consignment',
    label: 'Konsinyasi (Titip / Retur)',
    types: ['consignment_out', 'consignment_return'],
  },
  {
    key: 'transfer',
    label: 'Transfer Cabang',
    types: ['transfer_out', 'transfer_in'],
  },
  {
    key: 'return',
    label: 'Retur & Void',
    types: ['sales_return', 'void_return', 'distributor_return'],
  },
  { key: 'adjustment', label: 'Penyesuaian / Opname', types: ['adjustment'] },
];

export const ProductMutationModal: React.FC<ProductMutationModalProps> = ({
  product,
  stockLogs,
  branches,
  activeBranch,
  isBranchLocked,
  store,
  operatorName,
  onClose,
}) => {
  const [branchFilter, setBranchFilter] = useState<string>(
    isBranchLocked ? activeBranch.id : 'all'
  );
  const [typeGroup, setTypeGroup] = useState<string>('all');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'in' | 'out'>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [query, setQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);

  const activeBranches = useMemo(() => branches.filter((b) => b.active), [branches]);
  const isBook = resolveProductType(product) === 'book';

  // Logs belonging strictly to this product
  const productLogs = useMemo(
    () => stockLogs.filter((l) => l.productId === product.id),
    [stockLogs, product.id]
  );

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const selectedGroup = LOG_TYPE_GROUPS.find((g) => g.key === typeGroup);
    return productLogs.filter((log) => {
      if (branchFilter !== 'all') {
        const logBranchId = log.branchId || activeBranch.id;
        if (logBranchId !== branchFilter) return false;
      }
      if (selectedGroup?.types && !selectedGroup.types.includes(log.type)) {
        return false;
      }
      if (directionFilter === 'in' && log.quantityChange <= 0) return false;
      if (directionFilter === 'out' && log.quantityChange >= 0) return false;

      const logDate = (log.createdAt || '').slice(0, 10);
      if (dateFrom && logDate && logDate < dateFrom) return false;
      if (dateTo && logDate && logDate > dateTo) return false;

      if (q) {
        const hay = [
          log.reason,
          log.referenceId,
          log.actorName,
          log.branchName,
          STOCK_LOG_LABELS[log.type] || log.type,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    productLogs,
    branchFilter,
    activeBranch.id,
    typeGroup,
    directionFilter,
    dateFrom,
    dateTo,
    query,
  ]);

  useEffect(() => {
    setPage(1);
  }, [branchFilter, typeGroup, directionFilter, dateFrom, dateTo, query]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / DEFAULT_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedLogs = useMemo(() => {
    const start = (safePage - 1) * DEFAULT_PAGE_SIZE;
    return filteredLogs.slice(start, start + DEFAULT_PAGE_SIZE);
  }, [filteredLogs, safePage]);

  const stats = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const l of filteredLogs) {
      if (l.quantityChange > 0) totalIn += l.quantityChange;
      else if (l.quantityChange < 0) totalOut += Math.abs(l.quantityChange);
    }
    return {
      totalIn,
      totalOut,
      net: totalIn - totalOut,
      count: filteredLogs.length,
    };
  }, [filteredLogs]);

  const selectedBranchObj =
    branchFilter === 'all'
      ? null
      : activeBranches.find((b) => b.id === branchFilter) || activeBranch;

  const displayedCurrentStock =
    branchFilter === 'all'
      ? getProductBranchStock(product, 'all')
      : getProductBranchStock(product, branchFilter);

  const selectedBranchLabel = selectedBranchObj
    ? selectedBranchObj.name
    : activeBranches.length > 1
      ? 'Semua Cabang'
      : activeBranch.name;

  const hasActiveFilters =
    (!isBranchLocked && branchFilter !== 'all') ||
    typeGroup !== 'all' ||
    directionFilter !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    Boolean(query.trim());

  const resetFilters = () => {
    setBranchFilter(isBranchLocked ? activeBranch.id : 'all');
    setTypeGroup('all');
    setDirectionFilter('all');
    setDateFrom('');
    setDateTo('');
    setQuery('');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-5xl my-auto overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-200/90 dark:border-zinc-800 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-400 shrink-0">
              <History className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-mono font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                  {isBook ? 'BUKU' : 'ATK'}
                </span>
                <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100 font-[var(--font-display)] truncate">
                  Kartu Mutasi Detail — {product.name}
                </h2>
              </div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-mono">SKU: {product.sku}</span>
                {product.barcode && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">
                      {isBook ? 'ISBN' : 'Barcode'}: {product.barcode}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{product.category}</span>
                {product.shelfLocation && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-brand-700 dark:text-brand-400">
                      Rak {product.shelfLocation}
                    </span>
                  </>
                )}
                {product.packUnit && (product.packConversion || 1) > 1 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">
                      1 {product.packUnit} = {product.packConversion} {product.unit}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={filteredLogs.length === 0}
              onClick={() =>
                exportProductStockCardPdf({
                  store,
                  operatorName,
                  product,
                  branchLabel: selectedBranchLabel,
                  currentStock: displayedCurrentStock,
                  logs: filteredLogs,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-brand-800 dark:text-brand-200 bg-brand-50 dark:bg-brand-900/30 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 dark:hover:bg-brand-900/50 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              Cetak PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-white rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="px-5 py-3.5 bg-zinc-50/80 dark:bg-zinc-900/50 border-b border-zinc-200/90 dark:border-zinc-800 shrink-0 space-y-3">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3.5 py-2.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>Stok Saat Ini ({selectedBranchLabel})</span>
                <Package className="w-3.5 h-3.5 text-zinc-400" />
              </div>
              <p className="text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
                {formatNumber(displayedCurrentStock)}{' '}
                <span className="text-xs font-normal text-zinc-500">{product.unit}</span>
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3.5 py-2.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>Total Stok Masuk</span>
                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600" />
              </div>
              <p className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                +{formatNumber(stats.totalIn)}{' '}
                <span className="text-xs font-normal text-zinc-500">{product.unit}</span>
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3.5 py-2.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>Total Stok Keluar</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-rose-600" />
              </div>
              <p className="text-lg font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
                -{formatNumber(stats.totalOut)}{' '}
                <span className="text-xs font-normal text-zinc-500">{product.unit}</span>
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-3.5 py-2.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>Catatan Mutasi</span>
                <History className="w-3.5 h-3.5 text-zinc-400" />
              </div>
              <p className="text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
                {formatNumber(stats.count)}{' '}
                <span className="text-xs font-normal text-zinc-500">
                  (Net {stats.net >= 0 ? `+${formatNumber(stats.net)}` : formatNumber(stats.net)})
                </span>
              </p>
            </div>
          </div>

          {/* Multi-branch stock breakdown strip if > 1 branch */}
          {activeBranches.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-zinc-500 dark:text-zinc-400">
                <Building2 className="w-3.5 h-3.5" />
                Stok per Cabang:
              </span>
              {activeBranches.map((b) => {
                const bStock = getProductBranchStock(product, b.id);
                return (
                  <button
                    key={b.id}
                    type="button"
                    disabled={isBranchLocked && b.id !== activeBranch.id}
                    onClick={() =>
                      setBranchFilter((cur) => (cur === b.id && !isBranchLocked ? 'all' : b.id))
                    }
                    className={`px-2 py-0.5 rounded-md border font-mono cursor-pointer disabled:opacity-50 ${
                      branchFilter === b.id
                        ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/40 text-brand-800 dark:text-brand-200 font-semibold'
                        : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {b.name}: {formatNumber(bStock)} {product.unit}
                  </button>
                );
              })}
            </div>
          )}

          {/* Filter Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari no. nota / referensi, keterangan, sekolah, atau petugas..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-brand-600"
              />
            </div>

            {activeBranches.length > 1 && !isBranchLocked && (
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-brand-600"
              >
                <option value="all">Semua Cabang</option>
                {activeBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}

            <select
              value={typeGroup}
              onChange={(e) => setTypeGroup(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-brand-600"
            >
              {LOG_TYPE_GROUPS.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>

            <div className="inline-flex items-center p-0.5 bg-zinc-200/70 dark:bg-zinc-800 rounded-lg text-xs">
              {(
                [
                  ['all', 'Semua'],
                  ['in', 'Masuk (+)'],
                  ['out', 'Keluar (-)'],
                ] as const
              ).map(([dir, label]) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => setDirectionFilter(dir)}
                  className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                    directionFilter === dir
                      ? 'bg-white dark:bg-[#121620] text-zinc-900 dark:text-zinc-100 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1 text-xs">
              <Calendar className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="Dari tanggal"
                className="px-2 py-1 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-brand-600"
              />
              <span className="text-zinc-400">–</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="Sampai tanggal"
                className="px-2 py-1 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-brand-600"
              />
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Ledger Table */}
        <div className="flex-1 overflow-y-auto">
          {filteredLogs.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <History className="w-8 h-8 text-zinc-300 dark:text-zinc-600 mx-auto" />
              <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                {productLogs.length === 0
                  ? 'Belum ada riwayat mutasi untuk barang ini'
                  : 'Tidak ada mutasi yang sesuai filter'}
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
                {productLogs.length === 0
                  ? 'Setiap penjualan kasir, pembelian restok, transaksi SIPLah, titip konsinyasi, retur, maupun stok opname untuk barang ini akan tercatat otomatis di sini.'
                  : 'Coba ubah rentang tanggal, cabang, atau kata kunci pencarian.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-zinc-200/90 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400 font-medium">
                    <th className="py-2.5 px-4 whitespace-nowrap">Waktu</th>
                    {activeBranches.length > 1 && <th className="py-2.5 px-3">Cabang</th>}
                    <th className="py-2.5 px-3">Jenis Mutasi</th>
                    <th className="py-2.5 px-3">No. Ref</th>
                    <th className="py-2.5 px-3 text-right">Awal</th>
                    <th className="py-2.5 px-3 text-right">Masuk / Keluar</th>
                    <th className="py-2.5 px-3 text-right">Akhir</th>
                    <th className="py-2.5 px-4">Keterangan &amp; Petugas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {paginatedLogs.map((log) => {
                    const isPositive = log.quantityChange >= 0;
                    return (
                      <tr
                        key={log.id}
                        className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono tabular-nums text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                          {formatDateTime(log.createdAt)}
                        </td>
                        {activeBranches.length > 1 && (
                          <td className="py-2.5 px-3 text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                            {log.branchName || activeBranch.name}
                          </td>
                        )}
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              isPositive
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {isPositive ? (
                              <ArrowDownLeft className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                            )}
                            {STOCK_LOG_LABELS[log.type] || log.type}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                          {log.referenceId || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                          {formatNumber(log.stockBefore)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            isPositive
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {log.quantityChange > 0
                            ? `+${formatNumber(log.quantityChange)}`
                            : formatNumber(log.quantityChange)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          {formatNumber(log.stockAfter)}
                        </td>
                        <td className="py-2.5 px-4 text-zinc-700 dark:text-zinc-300">
                          <div>{log.reason || '-'}</div>
                          <div className="text-[11px] text-zinc-400 dark:text-zinc-500 mt-0.5">
                            Oleh: {log.actorName}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Pagination + Footer */}
        <div className="border-t border-zinc-200/90 dark:border-zinc-800 shrink-0">
          {filteredLogs.length > DEFAULT_PAGE_SIZE && (
            <TablePagination
              totalItems={filteredLogs.length}
              currentPage={safePage}
              itemLabel="mutasi"
              onPageChange={setPage}
            />
          )}
          <div className="px-5 py-3 bg-zinc-50/80 dark:bg-zinc-900/60 flex items-center justify-between gap-3 text-xs">
            <span className="text-zinc-500 dark:text-zinc-400">
              Menampilkan{' '}
              <strong className="font-mono text-zinc-800 dark:text-zinc-200">
                {formatNumber(filteredLogs.length)}
              </strong>{' '}
              dari{' '}
              <strong className="font-mono text-zinc-800 dark:text-zinc-200">
                {formatNumber(productLogs.length)}
              </strong>{' '}
              riwayat mutasi barang ini.
            </span>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 bg-white dark:bg-[#121620] border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
