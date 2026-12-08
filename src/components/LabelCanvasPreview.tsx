import React, { useMemo } from 'react';
import {
  BranchRecord,
  LabelElement,
  LabelTemplate,
  Product,
  StoreConfig,
} from '../types/pos';
import {
  renderBarcodeDataUrl,
  resolveBarcodeValue,
  resolveElementText,
} from '../lib/labelEngine';

// 1 mm = 3.7795275591 CSS px at 96 DPI; 1 pt = 1.3333333 CSS px
const MM_TO_PX = 96 / 25.4;
const PT_TO_PX = 96 / 72;

interface LabelCanvasPreviewProps {
  template: LabelTemplate;
  product: Product;
  store: StoreConfig;
  branch?: BranchRecord;
  scale?: number; // multiplier on real 96dpi mm size (e.g. 1 = real size, 2.5 = zoomed editor)
  interactive?: boolean;
  showGrid?: boolean;
  selectedElementId?: string | null;
  onSelectElement?: (id: string | null) => void;
  onStartDrag?: (
    e: React.PointerEvent,
    el: LabelElement,
    mode: 'move' | 'resize'
  ) => void;
  printUnits?: boolean; // when true, renders with literal CSS mm units for window.print()
}

export const LabelCanvasPreview: React.FC<LabelCanvasPreviewProps> = ({
  template,
  product,
  store,
  branch,
  scale = 1,
  interactive = false,
  showGrid = false,
  selectedElementId = null,
  onSelectElement,
  onStartDrag,
  printUnits = false,
}) => {
  const pxPerMm = MM_TO_PX * scale;

  const widthStyle = printUnits
    ? `${template.labelWidthMm}mm`
    : `${template.labelWidthMm * pxPerMm}px`;
  const heightStyle = printUnits
    ? `${template.labelHeightMm}mm`
    : `${template.labelHeightMm * pxPerMm}px`;
  const radiusStyle = printUnits
    ? `${template.borderRadiusMm}mm`
    : `${template.borderRadiusMm * pxPerMm}px`;

  const barcodeUrls = useMemo(() => {
    const map: Record<string, string> = {};
    for (const el of template.elements) {
      if (el.visible && el.type === 'barcode') {
        const val = resolveBarcodeValue(el, product);
        map[el.id] = renderBarcodeDataUrl({
          value: val,
          format: el.barcodeFormat,
          showText: el.showBarcodeText,
          lineColor: el.color || '#0f172a',
        });
      }
    }
    return map;
  }, [template.elements, product]);

  const gridStepPx = 2 * pxPerMm;

  return (
    <div
      onPointerDown={(e) => {
        if (interactive && e.target === e.currentTarget && onSelectElement) {
          onSelectElement(null);
        }
      }}
      style={{
        width: widthStyle,
        height: heightStyle,
        borderRadius: radiusStyle,
        backgroundImage:
          interactive && showGrid
            ? `linear-gradient(to right, rgba(148,163,184,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.18) 1px, transparent 1px)`
            : undefined,
        backgroundSize:
          interactive && showGrid ? `${gridStepPx}px ${gridStepPx}px` : undefined,
      }}
      className={`relative bg-white text-slate-900 select-none overflow-hidden shrink-0 ${
        template.showBorder ? 'border border-slate-300' : 'border border-dashed border-slate-200'
      }`}
    >
      {template.elements
        .filter((el) => el.visible)
        .map((el) => {
          const isSelected = interactive && selectedElementId === el.id;
          const left = printUnits ? `${el.x}mm` : `${el.x * pxPerMm}px`;
          const top = printUnits ? `${el.y}mm` : `${el.y * pxPerMm}px`;
          const w = printUnits ? `${el.w}mm` : `${el.w * pxPerMm}px`;
          const h = printUnits ? `${el.h}mm` : `${el.h * pxPerMm}px`;
          const fontSize = printUnits
            ? `${el.fontSize}pt`
            : `${el.fontSize * PT_TO_PX * scale}px`;

          const text = el.type === 'barcode' || el.type === 'divider'
            ? ''
            : resolveElementText(el, product, store, branch);

          const justifyClass =
            el.align === 'center'
              ? 'justify-center text-center'
              : el.align === 'right'
                ? 'justify-end text-right'
                : 'justify-start text-left';

          return (
            <div
              key={el.id}
              onPointerDown={(e) => {
                if (!interactive) return;
                e.stopPropagation();
                onSelectElement?.(el.id);
                onStartDrag?.(e, el, 'move');
              }}
              style={{
                left,
                top,
                width: w,
                height: h,
                backgroundColor: el.bgColor || undefined,
                borderRadius: el.bgColor ? (printUnits ? '0.8mm' : `${0.8 * pxPerMm}px`) : undefined,
              }}
              className={`absolute flex items-center ${justifyClass} ${
                interactive
                  ? isSelected
                    ? 'ring-2 ring-brand-600 ring-offset-0 cursor-move z-20'
                    : 'hover:ring-1 hover:ring-brand-500/70 cursor-move z-10'
                  : ''
              }`}
            >
              {el.type === 'divider' ? (
                <div
                  style={{
                    width: '100%',
                    height: printUnits
                      ? `${Math.max(0.2, el.h * 0.45)}mm`
                      : `${Math.max(1, el.h * 0.45 * pxPerMm)}px`,
                    backgroundColor: el.color || '#cbd5e1',
                  }}
                />
              ) : el.type === 'barcode' ? (
                barcodeUrls[el.id] ? (
                  <img
                    src={barcodeUrls[el.id]}
                    alt={`Barcode ${resolveBarcodeValue(el, product)}`}
                    draggable={false}
                    className="w-full h-full object-fill pointer-events-none"
                  />
                ) : (
                  <span className="text-[9px] font-mono text-slate-400">Barcode</span>
                )
              ) : (
                <div
                  style={{
                    color: el.color || '#0f172a',
                    fontSize,
                    fontWeight: el.fontWeight === 'bold' ? 700 : 400,
                    lineHeight: 1.15,
                    paddingLeft: el.bgColor
                      ? printUnits
                        ? '1mm'
                        : `${1 * pxPerMm}px`
                      : printUnits
                        ? '0.3mm'
                        : `${0.3 * pxPerMm}px`,
                    paddingRight: el.bgColor
                      ? printUnits
                        ? '1mm'
                        : `${1 * pxPerMm}px`
                      : printUnits
                        ? '0.3mm'
                        : `${0.3 * pxPerMm}px`,
                    display: '-webkit-box',
                    WebkitLineClamp: el.maxLines === 2 ? 2 : 1,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    wordBreak: 'break-word',
                    width: '100%',
                  }}
                  className="font-sans pointer-events-none"
                >
                  {text}
                </div>
              )}

              {interactive && isSelected && (
                <button
                  type="button"
                  aria-label="Ubah ukuran elemen"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onStartDrag?.(e, el, 'resize');
                  }}
                  className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 rounded-xs border border-white bg-brand-600 shadow-xs cursor-nwse-resize z-30"
                />
              )}
            </div>
          );
        })}
    </div>
  );
};
