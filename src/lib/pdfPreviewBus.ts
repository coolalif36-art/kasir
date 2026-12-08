import type jsPDF from 'jspdf';
import type { WebPrintResult } from './webPrint';

export interface PdfPreviewPayload {
  id: string;
  title: string;
  filename: string;
  blobUrl: string;
  previewBase64: string;
  autoPrintBase64: string;
  pageCount: number;
  sizeBytes: number;
  customPrintHandler?: () => Promise<WebPrintResult | void> | WebPrintResult | void;
}

type Listener = (payload: PdfPreviewPayload | null) => void;

const listeners = new Set<Listener>();
let currentPayload: PdfPreviewPayload | null = null;

function notify() {
  listeners.forEach((cb) => cb(currentPayload));
}

export function subscribePdfPreview(cb: Listener): () => void {
  listeners.add(cb);
  cb(currentPayload);
  return () => {
    listeners.delete(cb);
  };
}

function extractBase64FromDataUri(dataUri: string): string {
  const commaIdx = dataUri.indexOf(',');
  return commaIdx >= 0 ? dataUri.slice(commaIdx + 1) : dataUri;
}

export function openPdfPreview(
  doc: jsPDF,
  filename: string,
  title: string,
  options?: {
    customPrintHandler?: () => Promise<WebPrintResult | void> | WebPrintResult | void;
  }
): void {
  if (currentPayload?.blobUrl) {
    URL.revokeObjectURL(currentPayload.blobUrl);
  }
  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  const previewBase64 = extractBase64FromDataUri(doc.output('datauristring'));

  // Embed PDF OpenAction autoPrint so opening in an unsandboxed browser tab pops the print dialog immediately
  let autoPrintBase64 = previewBase64;
  try {
    doc.autoPrint();
    autoPrintBase64 = extractBase64FromDataUri(doc.output('datauristring'));
  } catch {
    autoPrintBase64 = previewBase64;
  }

  const pageCount =
    typeof doc.getNumberOfPages === 'function' ? doc.getNumberOfPages() : 1;

  currentPayload = {
    id: `pdf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    filename,
    blobUrl,
    previewBase64,
    autoPrintBase64,
    pageCount,
    sizeBytes: blob.size,
    customPrintHandler: options?.customPrintHandler,
  };
  notify();
}

export function closePdfPreview(): void {
  if (currentPayload?.blobUrl) {
    URL.revokeObjectURL(currentPayload.blobUrl);
  }
  currentPayload = null;
  notify();
}
