import React from 'react';
import { CheckSquare, ChevronLeft, ChevronRight, Trash2, X } from 'lucide-react';
import { formatNumber } from '../lib/pricing';

export const DEFAULT_PAGE_SIZE = 50;

interface TablePaginationProps {
  totalItems: number;
  currentPage: number;
  pageSize?: number;
  itemLabel?: string;
  onPageChange: (page: number) => void;
}

export const TablePagination: React.FC<TablePaginationProps> = ({
  totalItems,
  currentPage,
  pageSize = DEFAULT_PAGE_SIZE,
  itemLabel = 'data',
  onPageChange,
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  if (totalItems === 0) return null;

  const getPageNumbers = (): Array<number | 'ellipsis'> => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: Array<number | 'ellipsis'> = [1];
    const left = Math.max(2, safePage - 1);
    const right = Math.min(totalPages - 1, safePage + 1);

    if (left > 2) pages.push('ellipsis');
    for (let p = left; p <= right; p += 1) pages.push(p);
    if (right < totalPages - 1) pages.push('ellipsis');
    pages.push(totalPages);
    return pages;
  };

  return (
    <div className="flex flex-col gap-3 border-t border-zinc-200/90 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-xs text-zinc-600 dark:text-zinc-400 font-mono tabular-nums">
        Menampilkan{' '}
        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
          {formatNumber(startIdx)}–{formatNumber(endIdx)}
        </span>{' '}
        dari{' '}
        <span className="font-semibold text-zinc-900 dark:text-zinc-100">
          {formatNumber(totalItems)}
        </span>{' '}
        {itemLabel} ({pageSize}/halaman)
      </p>

      {totalPages > 1 && (
        <div className="flex items-center gap-1 self-end sm:self-auto">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sebelumnya</span>
          </button>

          {getPageNumbers().map((item, idx) =>
            item === 'ellipsis' ? (
              <span
                key={`el-${idx}`}
                className="px-1.5 text-xs text-zinc-400 dark:text-zinc-500 select-none"
              >
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                onClick={() => onPageChange(item)}
                className={`min-w-[30px] rounded-lg px-2 py-1.5 text-xs font-mono font-semibold tabular-nums transition-colors cursor-pointer ${
                  item === safePage
                    ? 'bg-brand-700 text-white'
                    : 'border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                }`}
              >
                {item}
              </button>
            )
          )}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
          >
            <span className="hidden sm:inline">Berikutnya</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

interface BulkSelectionBarProps {
  selectedCount: number;
  totalSelectableCount: number;
  allOnPageSelected: boolean;
  itemLabel: string;
  deleting?: boolean;
  onSelectAllFiltered: () => void;
  onClearSelection: () => void;
  onRequestDelete: () => void;
}

export const BulkSelectionBar: React.FC<BulkSelectionBarProps> = ({
  selectedCount,
  totalSelectableCount,
  allOnPageSelected,
  itemLabel,
  deleting = false,
  onSelectAllFiltered,
  onClearSelection,
  onRequestDelete,
}) => {
  if (selectedCount <= 0) return null;

  const canSelectAllAcrossPages =
    allOnPageSelected && selectedCount < totalSelectableCount;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-200/90 dark:border-rose-900/70 bg-rose-50/90 dark:bg-rose-950/35 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2.5 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-rose-800 dark:text-rose-200">
          <CheckSquare className="h-4 w-4 text-rose-600 dark:text-rose-400" />
          <span className="font-mono tabular-nums">{formatNumber(selectedCount)}</span>{' '}
          {itemLabel} dipilih
        </span>

        {canSelectAllAcrossPages && (
          <button
            type="button"
            onClick={onSelectAllFiltered}
            className="font-semibold text-brand-700 dark:text-brand-400 hover:underline cursor-pointer"
          >
            Pilih semua {formatNumber(totalSelectableCount)} {itemLabel}
          </button>
        )}

        {selectedCount === totalSelectableCount && totalSelectableCount > DEFAULT_PAGE_SIZE && (
          <span className="text-rose-700/80 dark:text-rose-300/80">
            (Seluruh {formatNumber(totalSelectableCount)} {itemLabel} terpilih)
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onClearSelection}
          disabled={deleting}
          className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121620] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" />
          Batal Pilih
        </button>
        <button
          type="button"
          onClick={onRequestDelete}
          disabled={deleting}
          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
        >
          <Trash2 className="h-3.5 w-3.5" />
          {deleting
            ? 'Menghapus...'
            : `Hapus Terpilih (${formatNumber(selectedCount)})`}
        </button>
      </div>
    </div>
  );
};

interface BulkDeleteConfirmModalProps {
  open: boolean;
  count: number;
  itemLabel: string;
  description?: string;
  deleting?: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

export const BulkDeleteConfirmModal: React.FC<BulkDeleteConfirmModalProps> = ({
  open,
  count,
  itemLabel,
  description,
  deleting = false,
  onCancel,
  onConfirm,
}) => {
  if (!open || count <= 0) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-[#121620] border border-zinc-200/90 dark:border-zinc-800 rounded-2xl w-full max-w-sm p-5 space-y-4">
        <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
          Hapus {formatNumber(count)} {itemLabel}?
        </h3>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {description ||
            `Sebanyak ${formatNumber(count)} ${itemLabel} yang dipilih akan dihapus secara permanen dari master data. Tindakan ini tidak dapat dibatalkan.`}
        </p>
        <div className="flex justify-end gap-3">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="px-4 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 border border-zinc-200/90 dark:border-zinc-800 rounded-lg cursor-pointer disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className="px-4 py-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-60"
          >
            {deleting ? 'Menghapus...' : `Ya, Hapus (${formatNumber(count)})`}
          </button>
        </div>
      </div>
    </div>
  );
};
