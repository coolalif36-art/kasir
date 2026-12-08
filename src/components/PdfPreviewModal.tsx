import React, { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FileText, Printer, X } from 'lucide-react';
import {
  PdfPreviewPayload,
  closePdfPreview,
  subscribePdfPreview,
} from '../lib/pdfPreviewBus';
import { isRunningInIframe, printPdfViaServerTab } from '../lib/webPrint';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const PdfPreviewModal: React.FC = () => {
  const [payload, setPayload] = useState<PdfPreviewPayload | null>(null);
  const [printFeedback, setPrintFeedback] = useState<{
    text: string;
    tabUrl?: string;
    isInfo?: boolean;
  } | null>(null);
  const [printing, setPrinting] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => subscribePdfPreview(setPayload), []);

  useEffect(() => {
    setPrintFeedback(null);
    setPrinting(false);
    if (!payload) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closePdfPreview();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [payload]);

  if (!payload) return null;

  const handleDownload = () => {
    const link = document.createElement('a');
    link.href = payload.blobUrl;
    link.download = payload.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleOpenInNewTab = () => {
    setPrintFeedback(null);
    const opened = printPdfViaServerTab(payload.previewBase64, payload.filename);
    if (!opened) {
      setPrintFeedback({
        text: 'Tidak dapat membuka tab baru secara otomatis. Klik tombol "Unduh PDF" untuk menyimpan dan mencetak.',
      });
    }
  };

  const handlePrint = async () => {
    setPrintFeedback(null);
    setPrinting(true);
    try {
      // 1. Receipts & Labels use crisp HTML 1:1 mm print (auto-escapes iframe via /api/print/render)
      if (payload.customPrintHandler) {
        const res = await payload.customPrintHandler();
        if (res?.openedInNewTab) {
          setPrintFeedback({
            isInfo: true,
            text: 'Halaman cetak dibuka di tab baru — dialog printer akan muncul otomatis.',
          });
        } else if (res?.blockedBySandbox) {
          setPrintFeedback({
            text: 'Browser memblokir jendela cetak otomatis. Izinkan pop-up untuk situs ini atau unduh PDF.',
            tabUrl: res.printTabUrl || payload.blobUrl,
          });
        }
        return;
      }

      // 2. Pure PDF reports inside an iframe: open real HTTP autoPrint PDF in a fresh unsandboxed tab in 1 click
      if (isRunningInIframe()) {
        const opened = printPdfViaServerTab(payload.autoPrintBase64, payload.filename);
        if (opened) {
          setPrintFeedback({
            isInfo: true,
            text: 'Dokumen PDF dibuka di tab baru dengan perintah cetak otomatis.',
          });
          return;
        }
      }

      // 3. Normal top-level tab: try direct PDF iframe print first, fall back to server PDF tab
      const win = iframeRef.current?.contentWindow;
      if (win) {
        let beforePrint = false;
        const onBefore = () => {
          beforePrint = true;
        };
        window.addEventListener('beforeprint', onBefore);
        const t0 = performance.now();
        try {
          win.focus();
          win.print();
        } catch {
          // Handled by fallback below
        }
        const elapsed = performance.now() - t0;
        window.setTimeout(() => {
          window.removeEventListener('beforeprint', onBefore);
          if (!beforePrint && elapsed < 120) {
            const opened = printPdfViaServerTab(payload.autoPrintBase64, payload.filename);
            if (!opened) {
              setPrintFeedback({
                text: 'Gunakan tombol "Tab Baru" atau "Unduh PDF" untuk mencetak dokumen ini.',
                tabUrl: payload.blobUrl,
              });
            }
          }
        }, 220);
        return;
      }

      printPdfViaServerTab(payload.autoPrintBase64, payload.filename);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau PDF ${payload.title}`}
      className="fixed inset-0 z-[70] flex flex-col bg-[#16181D]/95 backdrop-blur-xs"
    >
      {/* Google Drive-style Top Viewer Toolbar */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-white/10 bg-[#1E2128] px-4 text-zinc-100">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-600 text-white">
            <FileText className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-white">
              {payload.title}
            </div>
            <div className="flex items-center gap-2 text-[11px] text-zinc-400 font-mono tabular-nums truncate">
              <span className="truncate">{payload.filename}</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">{payload.pageCount} halaman</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">{formatBytes(payload.sizeBytes)}</span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={handleOpenInNewTab}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-200 whitespace-nowrap transition-colors hover:bg-white/15 hover:text-white"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Tab Baru</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            disabled={printing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-white/20 disabled:opacity-60"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>{printing ? 'Menyiapkan...' : 'Cetak'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-brand-500"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Unduh PDF</span>
          </button>
          <button
            type="button"
            onClick={closePdfPreview}
            aria-label="Tutup pratinjau PDF"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {printFeedback && (
        <div
          className={`flex flex-wrap items-center justify-center gap-3 border-b px-4 py-2 text-xs ${
            printFeedback.isInfo
              ? 'border-emerald-500/30 bg-emerald-950/60 text-emerald-100'
              : 'border-amber-500/30 bg-amber-950/70 text-amber-100'
          }`}
        >
          <span>{printFeedback.text}</span>
          {printFeedback.tabUrl && (
            <a
              href={printFeedback.tabUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1 font-semibold text-zinc-950 hover:bg-amber-400 whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Buka Halaman Cetak
            </a>
          )}
        </div>
      )}

      {/* Embedded Document Viewport */}
      <div className="relative flex-1 bg-[#2A2D34] p-2 sm:p-4 overflow-hidden">
        <div className="mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-white/10 bg-[#525659] shadow-2xl">
          <iframe
            ref={iframeRef}
            key={payload.id}
            src={`${payload.blobUrl}#toolbar=1&navpanes=0&view=FitH`}
            title={payload.title}
            className="h-full w-full flex-1 border-0 bg-[#525659]"
          />
        </div>
      </div>

      {/* Subtle Helper Bar */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/10 bg-[#1E2128] px-4 py-2 text-[11px] text-zinc-400">
        <span>
          Pratinjau dokumen PDF siap cetak — tekan <strong className="text-zinc-200">Cetak</strong> untuk print langsung atau <strong className="text-zinc-200">Unduh PDF</strong> untuk menyimpan.
        </span>
        <button
          type="button"
          onClick={closePdfPreview}
          className="text-zinc-300 hover:text-white font-medium whitespace-nowrap"
        >
          Tutup (Esc)
        </button>
      </div>
    </div>
  );
};
