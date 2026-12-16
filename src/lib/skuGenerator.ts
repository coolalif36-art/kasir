import { CategoryRecord, Product, ProductType, SkuSettings, StoreConfig } from '../types/pos';

export const DEFAULT_SKU_SETTINGS: SkuSettings = {
  autoGenerate: true,
  atkPrefix: 'ATK',
  bookPrefix: 'BKU',
  useCategoryCode: false,
  separator: '-',
  digits: 3,
  atkNextNumber: 1,
  bookNextNumber: 1,
};

export function sanitizeSkuPrefix(raw: string | undefined, fallback: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
  return cleaned || fallback;
}

export function normalizeSkuSettings(raw?: Partial<SkuSettings> | null): SkuSettings {
  const separator: SkuSettings['separator'] =
    raw?.separator === '' || raw?.separator === '/' || raw?.separator === '-'
      ? raw.separator
      : DEFAULT_SKU_SETTINGS.separator;

  const digitsRaw = Number(raw?.digits);
  const digits: SkuSettings['digits'] =
    digitsRaw === 3 || digitsRaw === 4 || digitsRaw === 5 || digitsRaw === 6
      ? digitsRaw
      : DEFAULT_SKU_SETTINGS.digits;

  const atkNextRaw = Math.floor(Number(raw?.atkNextNumber));
  const bookNextRaw = Math.floor(Number(raw?.bookNextNumber));

  return {
    autoGenerate: raw?.autoGenerate !== false,
    atkPrefix: sanitizeSkuPrefix(raw?.atkPrefix, DEFAULT_SKU_SETTINGS.atkPrefix),
    bookPrefix: sanitizeSkuPrefix(raw?.bookPrefix, DEFAULT_SKU_SETTINGS.bookPrefix),
    useCategoryCode: Boolean(raw?.useCategoryCode),
    separator,
    digits,
    atkNextNumber: Number.isFinite(atkNextRaw) && atkNextRaw >= 1 ? Math.min(atkNextRaw, 9_999_999) : 1,
    bookNextNumber:
      Number.isFinite(bookNextRaw) && bookNextRaw >= 1 ? Math.min(bookNextRaw, 9_999_999) : 1,
  };
}

export function resolveSkuSettings(store?: Pick<StoreConfig, 'skuSettings'> | null): SkuSettings {
  return normalizeSkuSettings(store?.skuSettings);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function resolveEffectiveSkuPrefix(params: {
  mode: ProductType;
  categoryName?: string;
  categories?: CategoryRecord[];
  settings: SkuSettings;
}): string {
  const { mode, categoryName, categories, settings } = params;
  if (settings.useCategoryCode && categoryName && categories && categories.length > 0) {
    const matched = categories.find(
      (c) => c.name.trim().toLowerCase() === categoryName.trim().toLowerCase()
    );
    const catPrefix = sanitizeSkuPrefix(matched?.code, '');
    if (catPrefix) {
      return catPrefix;
    }
  }
  return mode === 'book'
    ? sanitizeSkuPrefix(settings.bookPrefix, DEFAULT_SKU_SETTINGS.bookPrefix)
    : sanitizeSkuPrefix(settings.atkPrefix, DEFAULT_SKU_SETTINGS.atkPrefix);
}

export interface GenerateNextSkuParams {
  products: Pick<Product, 'id' | 'sku'>[];
  categories?: CategoryRecord[];
  mode: ProductType;
  categoryName?: string;
  settings: SkuSettings;
  excludeProductId?: string;
}

export interface SkuSequenceInfo {
  prefix: string;
  highestNumber: number;
  nextNumber: number;
  nextSku: string;
}

/**
 * Generates the next guaranteed-unique SKU for the given prefix & settings.
 * Uses true numeric parsing of existing SKUs so sequences never get stuck at 99 or 999
 * and always expand smoothly (e.g. 099 -> 100 -> 999 -> 1000) while skipping any taken SKU.
 */
export function computeNextSkuInfo(params: GenerateNextSkuParams): SkuSequenceInfo {
  const { products, categories, mode, categoryName, settings, excludeProductId } = params;
  const prefix = resolveEffectiveSkuPrefix({ mode, categoryName, categories, settings });
  const sep = settings.separator;
  const digits = settings.digits;

  const usedSkus = new Set<string>();
  const prefixEsc = escapeRegExp(prefix);
  // Match PREFIX + optional separator (-, /, or none) + trailing integer digits
  const sepPattern = sep ? `${escapeRegExp(sep)}?` : '[-/]?';
  const seqRegex = new RegExp(`^${prefixEsc}${sepPattern}(\\d+)$`, 'i');

  let highestNumber = 0;

  for (const p of products) {
    if (excludeProductId && p.id === excludeProductId) continue;
    const skuNorm = String(p.sku || '').trim().toUpperCase();
    if (!skuNorm) continue;
    usedSkus.add(skuNorm);

    const match = skuNorm.match(seqRegex);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isSafeInteger(parsed) && parsed > highestNumber) {
        highestNumber = parsed;
      }
    }
  }

  const configuredMin = mode === 'book' ? settings.bookNextNumber : settings.atkNextNumber;
  let candidateNum = Math.max(1, highestNumber + 1, configuredMin);

  const formatCandidate = (n: number) => `${prefix}${sep}${String(n).padStart(digits, '0')}`;

  let candidateSku = formatCandidate(candidateNum);
  while (usedSkus.has(candidateSku.toUpperCase())) {
    candidateNum += 1;
    candidateSku = formatCandidate(candidateNum);
  }

  return {
    prefix,
    highestNumber,
    nextNumber: candidateNum,
    nextSku: candidateSku,
  };
}

export function generateNextSku(params: GenerateNextSkuParams): string {
  return computeNextSkuInfo(params).nextSku;
}
