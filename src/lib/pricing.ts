import {
  AppliedPriceTier,
  MemberTier,
  PriceMode,
  Product,
  StoreConfig,
  TransactionMemberTier,
} from '../types/pos';

export interface ResolvedPrice {
  unitPrice: number;
  appliedTier: AppliedPriceTier;
  retailPrice: number;
  savingsPerUnit: number;
  reasonLabel: string;
}

export function resolveItemPrice(
  product: Product,
  qty: number,
  memberTier: TransactionMemberTier,
  priceMode: PriceMode
): ResolvedPrice {
  const retail = Math.max(0, Number(product.priceRetail) || 0);
  const member = Math.max(0, Number(product.priceMember) || retail);
  const gold = Math.max(0, Number(product.priceGold) || member);
  const wholesale = Math.max(0, Number(product.priceWholesale) || gold);
  const minQty = Math.max(1, Number(product.wholesaleMinQty) || 5);

  let appliedTier: AppliedPriceTier = 'retail';
  let unitPrice = retail;
  let reasonLabel = 'Harga Eceran';

  if (priceMode !== 'auto') {
    appliedTier = priceMode;
    switch (priceMode) {
      case 'retail':
        unitPrice = retail;
        reasonLabel = 'Manual: Eceran';
        break;
      case 'member':
        unitPrice = member;
        reasonLabel = 'Manual: Member Pelajar';
        break;
      case 'gold':
        unitPrice = gold;
        reasonLabel = 'Manual: Instansi / Sekolah';
        break;
      case 'wholesale':
        unitPrice = wholesale;
        reasonLabel = 'Manual: Grosir / Reseller';
        break;
    }
  } else {
    const candidates: Array<{ tier: AppliedPriceTier; price: number; label: string }> = [
      { tier: 'retail', price: retail, label: 'Harga Eceran' },
    ];

    if (memberTier === 'silver') {
      candidates.push({ tier: 'member', price: member, label: 'Member Pelajar' });
    } else if (memberTier === 'gold') {
      candidates.push({ tier: 'gold', price: gold, label: 'Instansi / Sekolah' });
    } else if (memberTier === 'platinum') {
      candidates.push({ tier: 'wholesale', price: wholesale, label: 'Reseller / Grosir' });
    }

    if (qty >= minQty) {
      candidates.push({
        tier: 'wholesale',
        price: wholesale,
        label: `Grosir (>= ${minQty} ${product.unit})`,
      });
    }

    candidates.sort((a, b) => a.price - b.price);
    const best = candidates[0];
    appliedTier = best.tier;
    unitPrice = best.price;
    reasonLabel = best.label;
  }

  return {
    unitPrice,
    appliedTier,
    retailPrice: retail,
    savingsPerUnit: Math.max(0, retail - unitPrice),
    reasonLabel,
  };
}

export function computeMemberTier(totalSpent: number, store: StoreConfig): MemberTier {
  if (totalSpent >= store.platinumThreshold) return 'platinum';
  if (totalSpent >= store.goldThreshold) return 'gold';
  if (totalSpent >= store.silverThreshold) return 'silver';
  return 'regular';
}

export function formatRupiah(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(safe);
}

export function formatNumber(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('id-ID').format(safe);
}

export function formatCompactRupiah(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}Rp ${(abs / 1_000_000_000).toFixed(1)} M`;
  if (abs >= 1_000_000) return `${sign}Rp ${(abs / 1_000_000).toFixed(1)} Jt`;
  if (abs >= 1_000) return `${sign}Rp ${(abs / 1_000).toFixed(0)} Rb`;
  return `${sign}Rp ${Math.round(abs)}`;
}

export function parseIsoDate(iso?: string | null): Date {
  if (!iso) return new Date();
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

export function formatDateTime(iso?: string | null): string {
  const date = parseIsoDate(iso);
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatShortDate(date: Date): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
  }).format(date);
}
