import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Minus,
  PackagePlus,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  RotateCcw,
  Scale,
  ScanBarcode,
  Search,
  Trash2,
  Zap,
} from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { CurrencyInput } from '../../components/ui/CurrencyInput';
import { Modal } from '../../components/ui/Modal';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { formatPaisaPlain, formatPaisaToDisplay, tryParsePkrToPaisa, validatePkrInput } from '../../utils/currencyInput';
import {
  computeAmountToWeightBase,
  computeScaledAmountPaisa,
  formatQtyDisplay,
  formatQtyNumber,
  tryParseQtyInputToBase,
} from '../../utils/quantityInput';
import type {
  CustomerDetail,
  CustomerItem,
  GroceryUnitType,
  HeldSaleRecord,
  InventoryItem,
  SaleRecord,
} from '../../types/ipc';

interface CartItem {
  variantId: string;
  sku: string;
  designName: string;
  designCode: string;
  sizeName: string;
  colorName: string;
  unitType: GroceryUnitType;
  unitLabel: string;
  allowDecimalQty: boolean;
  qtyScale: 1 | 1000;
  unitPricePaisa: bigint;
  unitPriceDisplay: string;
  unitCostPaisa: bigint | null;
  unitCostDisplay: string;
  soldPricePkr: string;
  availableQty: number;
  quantity: number;
  discountPkr: string;
  nearestExpiryAt?: string | null;
  packSizeBase?: number | null;
  packUnitLabel?: string | null;
  boxPricePaisa?: bigint | null;
  saleUnitMode?: 'UNIT' | 'PACK' | 'HALF_PACK';
  isReturn?: boolean;
}

interface WeightEntryTarget {
  variantId: string;
  sku: string;
  designName: string;
  designCode: string;
  sizeName: string;
  colorName: string;
  unitType: GroceryUnitType;
  unitLabel: string;
  allowDecimalQty: boolean;
  qtyScale: 1 | 1000;
  unitPricePaisa: bigint;
  unitPriceDisplay: string;
  unitCostPaisa: bigint | null;
  unitCostDisplay: string;
  availableQty: number;
  nearestExpiryAt?: string | null;
  replaceExisting?: boolean;
}

function paisaToEditablePkr(paisa: bigint): string {
  const whole = paisa / 100n;
  const frac = paisa % 100n;
  return frac === 0n ? whole.toString() : `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

function makeClientRequestId(): string {
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface PosCheckoutTabProps {
  onOpenReturn?: () => void;
}

export function PosCheckoutTab({ onOpenReturn }: PosCheckoutTabProps = {}) {
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<InventoryItem[]>([]);
  const [searching, setSearching] = useState(false);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [invoiceDiscountPkr, setInvoiceDiscountPkr] = useState('');
  const [amountReceivedPkr, setAmountReceivedPkr] = useState('');
  const [notes, setNotes] = useState('');
  const [clientRequestId, setClientRequestId] = useState(() => makeClientRequestId());

  const [checkingOut, setCheckingOut] = useState(false);
  const [allowPriceOverride, setAllowPriceOverride] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSale, setLastSale] = useState<SaleRecord | null>(null);
  const [printMessage, setPrintMessage] = useState<string | null>(null);
  const [printingReceipt, setPrintingReceipt] = useState(false);

  // Customer / Udhaar checkout state
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [selectedCustomerDetail, setSelectedCustomerDetail] = useState<CustomerDetail | null>(null);
  const [isCreditSale, setIsCreditSale] = useState(false);
  const [advanceAppliedPkr, setAdvanceAppliedPkr] = useState('');
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [creditLimitOverrideReason, setCreditLimitOverrideReason] = useState('');

  // Phase 5: Quick-Tap loose items, Weight / Amount-to-Weight modal, and Hold / Park Bill
  const [quickTapItems, setQuickTapItems] = useState<InventoryItem[]>([]);
  const [weightTarget, setWeightTarget] = useState<WeightEntryTarget | null>(null);
  const [weightInput, setWeightInput] = useState('');
  const [amountInputPkr, setAmountInputPkr] = useState('');
  const [weightError, setWeightError] = useState<string | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const cashReceivedInputRef = useRef<HTMLInputElement | null>(null);
  const billScrollRef = useRef<HTMLDivElement | null>(null);
  const billRowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const qtyInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const cellInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const searchItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const cashEnterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const f8HoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const f8HoldFiredRef = useRef(false);
  const [f8Holding, setF8Holding] = useState(false);
  const latestCheckoutRef = useRef<{
    checkout: (andPrint: boolean, overrideAmountReceivedPkr?: string) => Promise<void>;
    payableAfterAdvance: bigint;
    canCheckout: boolean;
  }>({
    checkout: async () => {},
    payableAfterAdvance: 0n,
    canCheckout: false,
  });

  const [highlightedSearchIdx, setHighlightedSearchIdx] = useState(0);
  const searchNavigatedRef = useRef(false);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [lastRescannedVariantId, setLastRescannedVariantId] = useState<string | null>(null);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [extPriceDrafts, setExtPriceDrafts] = useState<Record<string, string>>({});
  const [packRateDrafts, setPackRateDrafts] = useState<Record<string, string>>({});
  const [cashEnterArmed, setCashEnterArmed] = useState(false);
  const [notFoundQuery, setNotFoundQuery] = useState<string | null>(null);
  const notFoundOkRef = useRef<HTMLButtonElement | null>(null);

  // Quick Add Product (F2) modal right on POS Counter
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [qaItemCode, setQaItemCode] = useState('');
  const [qaName, setQaName] = useState('');
  const [qaCostPkr, setQaCostPkr] = useState('');
  const [qaPricePkr, setQaPricePkr] = useState('');
  const [qaStock, setQaStock] = useState('10');
  const [qaBarcode, setQaBarcode] = useState('');
  const [qaSaving, setQaSaving] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const [defaultCategoryId, setDefaultCategoryId] = useState('');

  const [heldBills, setHeldBills] = useState<HeldSaleRecord[]>([]);
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [parkingBill, setParkingBill] = useState(false);
  const [holdMessage, setHoldMessage] = useState<string | null>(null);

  const focusTableCell = useCallback((rowIdx: number, colIdx: number) => {
    const el = cellInputRefs.current[`${rowIdx}:${colIdx}`];
    if (el) {
      el.focus();
      el.select();
      return true;
    }
    return false;
  }, []);

  const handleCellArrowNav = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>, rowIdx: number, colIdx: number) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (rowIdx + 1 < cart.length) {
          setSelectedVariantId(cart[rowIdx + 1].variantId);
          if (!focusTableCell(rowIdx + 1, colIdx)) {
            focusTableCell(rowIdx + 1, 0);
          }
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (rowIdx > 0) {
          setSelectedVariantId(cart[rowIdx - 1].variantId);
          if (!focusTableCell(rowIdx - 1, colIdx)) {
            focusTableCell(rowIdx - 1, 0);
          }
        } else {
          barcodeInputRef.current?.focus();
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        for (let nextCol = colIdx + 1; nextCol <= 5; nextCol += 1) {
          if (focusTableCell(rowIdx, nextCol)) break;
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        for (let prevCol = colIdx - 1; prevCol >= 0; prevCol -= 1) {
          if (focusTableCell(rowIdx, prevCol)) break;
        }
      }
    },
    [cart, focusTableCell],
  );

  const loadHeldBills = useCallback(async () => {
    if (!window.poshak?.heldSales) return;
    const res = await window.poshak.heldSales.list();
    if (res.ok) {
      setHeldBills(res.data);
    }
  }, []);

  const loadCatalog = useCallback(async (searchTerm = '') => {
    if (!window.poshak) return;
    const trimmed = searchTerm.trim();
    if (!trimmed) {
      setSearchResults([]);
      const qtRes = await window.poshak.inventory.list({
        limit: 50,
        stockFilter: 'all',
      });
      if (qtRes.ok) {
        setQuickTapItems(qtRes.data.items.filter((i) => i.isQuickTap));
      }
      return;
    }
    setSearching(true);
    try {
      const res = await window.poshak.inventory.list({
        limit: 20,
        search: trimmed,
        stockFilter: 'all',
      });
      if (res.ok) {
        setSearchResults(res.data.items);
        setHighlightedSearchIdx(0);
      }
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    window.poshak?.inventory
      .list({ limit: 50, stockFilter: 'all' })
      .then((res) => {
        if (!cancelled && res.ok) {
          setQuickTapItems(res.data.items.filter((i) => i.isQuickTap));
        }
      });
    window.poshak?.heldSales?.list().then((res) => {
      if (!cancelled && res.ok) {
        setHeldBills(res.data);
      }
    });
    window.poshak?.customers
      ?.list({ limit: 100, includeInactive: false })
      .then((res) => {
        if (!cancelled && res.ok) {
          setCustomers(res.data.items);
        }
      });
    window.poshak?.settings?.list().then((res) => {
      if (!cancelled && res.ok) {
        const setting = res.data.find((s) => s.key === 'pos.allowPriceOverride');
        if (setting) {
          setAllowPriceOverride(setting.value !== 'false');
        }
      }
    });
    window.poshak?.catalog?.listCategories().then((res) => {
      if (!cancelled && res.ok && res.data.length > 0) {
        setDefaultCategoryId(res.data[0].id);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!selectedCustomerId || !window.poshak?.customers) {
      Promise.resolve().then(() => {
        if (!cancelled) {
          setSelectedCustomerDetail(null);
          setIsCreditSale(false);
          setAdvanceAppliedPkr('');
          setOverrideCreditLimit(false);
          setCreditLimitOverrideReason('');
        }
      });
      return () => {
        cancelled = true;
      };
    }
    window.poshak.customers.get({ id: selectedCustomerId }).then((res) => {
      if (!cancelled && res.ok) {
        setSelectedCustomerDetail(res.data);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCustomerId]);

  const addVariantToCart = useCallback(
    (
      entry: {
        variantId: string;
        sku: string;
        designName: string;
        designCode: string;
        sizeName: string;
        colorName: string;
        unitType?: GroceryUnitType;
        unitLabel?: string;
        allowDecimalQty?: boolean;
        qtyScale?: 1 | 1000;
        unitPricePaisa: bigint;
        unitPriceDisplay: string;
        unitCostPaisa?: bigint | null;
        unitCostDisplay?: string;
        availableQty: number;
        nearestExpiryAt?: string | null;
        packSizeBase?: number | null;
        packUnitLabel?: string | null;
        boxPricePaisa?: bigint | null;
        saleUnitMode?: 'UNIT' | 'PACK';
      },
      customQtyBase?: number,
      replaceExisting = false,
      boxPricePaisa?: bigint | null,
    ) => {
      setError(null);
      setLastSale(null);
      setPrintMessage(null);
      setHoldMessage(null);

      const unitType: GroceryUnitType = entry.unitType ?? 'PCS';
      const allowDecimalQty = Boolean(entry.allowDecimalQty);
      const qtyScale: 1 | 1000 = allowDecimalQty ? 1000 : 1;
      const unitLabel = entry.unitLabel ?? (unitType === 'KG' ? 'kg' : unitType === 'LITER' ? 'liter' : unitType === 'GRAM' ? 'g' : 'pcs');
      const addQty = customQtyBase ?? (qtyScale === 1000 ? 1000 : 1);

      // When scanned via Box barcode with a Box Rate (e.g. 8 pcs Box = Rs. 380 -> Rs. 47.50/pc),
      // apply the Box Rate directly to soldPricePkr with ZERO discount (no fake discount in Disc column).
      const isInitialPackMode = entry.saleUnitMode === 'PACK' && Boolean(entry.packSizeBase && entry.packSizeBase > 1);
      const effectiveBoxPrice = boxPricePaisa ?? entry.boxPricePaisa ?? null;
      const initialPerUnitPaisa =
        isInitialPackMode &&
        effectiveBoxPrice !== null &&
        effectiveBoxPrice > 0n &&
        entry.packSizeBase &&
        entry.packSizeBase > 1
          ? (effectiveBoxPrice + BigInt(entry.packSizeBase) / 2n) / BigInt(entry.packSizeBase)
          : entry.unitPricePaisa;

      setCart((prev) => {
        const existing = prev.find((c) => c.variantId === entry.variantId);
        if (existing) {
          const nextQty = replaceExisting ? addQty : existing.quantity + addQty;
          if (!replaceExisting) {
            setLastRescannedVariantId(entry.variantId);
            window.setTimeout(() => {
              billRowRefs.current[entry.variantId]?.scrollIntoView({
                block: 'nearest',
                behavior: 'smooth',
              });
            }, 30);
          }
          return prev.map((c) =>
            c.variantId === entry.variantId
              ? {
                  ...c,
                  quantity: nextQty,
                  availableQty: entry.availableQty,
                  ...(isInitialPackMode && effectiveBoxPrice && effectiveBoxPrice > 0n
                    ? {
                        saleUnitMode: 'PACK' as const,
                        soldPricePkr: paisaToEditablePkr(initialPerUnitPaisa),
                        boxPricePaisa: effectiveBoxPrice,
                      }
                    : {}),
                }
              : c,
          );
        }
        setLastRescannedVariantId(null);
        return [
          ...prev,
          {
            variantId: entry.variantId,
            sku: entry.sku,
            designName: entry.designName,
            designCode: entry.designCode,
            sizeName: entry.sizeName,
            colorName: entry.colorName,
            unitType,
            unitLabel,
            allowDecimalQty,
            qtyScale,
            unitPricePaisa: entry.unitPricePaisa,
            unitPriceDisplay: entry.unitPriceDisplay,
            unitCostPaisa: entry.unitCostPaisa ?? null,
            unitCostDisplay: entry.unitCostDisplay ?? 'Unknown',
            availableQty: entry.availableQty,
            nearestExpiryAt: entry.nearestExpiryAt ?? null,
            soldPricePkr: paisaToEditablePkr(initialPerUnitPaisa),
            quantity: addQty,
            discountPkr: '',
            packSizeBase: entry.packSizeBase ?? null,
            packUnitLabel: entry.packUnitLabel ?? null,
            boxPricePaisa: effectiveBoxPrice,
            saleUnitMode: entry.saleUnitMode ?? 'UNIT',
          },
        ];
      });
      setClientRequestId(makeClientRequestId());
      setSelectedVariantId(entry.variantId);
      setQtyDrafts((prev) => {
        if (!(entry.variantId in prev)) return prev;
        const next = { ...prev };
        delete next[entry.variantId];
        return next;
      });
      setExtPriceDrafts((prev) => {
        if (!(entry.variantId in prev)) return prev;
        const next = { ...prev };
        delete next[entry.variantId];
        return next;
      });
      setPackRateDrafts((prev) => {
        if (!(entry.variantId in prev)) return prev;
        const next = { ...prev };
        delete next[entry.variantId];
        return next;
      });
    },
    [],
  );

  const handleBarcodeScan = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim();
      if (!code || !window.poshak) return;
      setError(null);
      const res = await window.poshak.sales.lookupBarcode({ code });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      if (res.data.status !== 'FOUND_ACTIVE' || !res.data.variant) {
        if (res.data.status === 'UNKNOWN_BARCODE') {
          setNotFoundQuery(code);
          setSearch('');
          setSearchResults([]);
          return;
        }
        const msg =
          res.data.status === 'BARCODE_DEACTIVATED'
            ? `Barcode "${code}" is deactivated${res.data.barcode?.replacedByCode ? ` (replaced by ${res.data.barcode.replacedByCode})` : ''}.`
            : `Product for barcode "${code}" is archived.`;
        setError(msg);
        return;
      }

      const v = res.data.variant as typeof res.data.variant & {
        unitType?: GroceryUnitType;
        unitLabel?: string;
        allowDecimalQty?: boolean;
        qtyScale?: 1 | 1000;
        packSizeBase?: number | null;
        packUnitLabel?: string | null;
      };
      const lookupData = res.data as typeof res.data & {
        unitCostPaisa?: string | null;
        unitCostDisplay?: string;
        nearestExpiryAt?: string | null;
        isBoxBarcode?: boolean;
        scanQtyBase?: number;
        boxPricePaisa?: string | null;
      };
      const scanQtyToAdd =
        lookupData.isBoxBarcode && lookupData.scanQtyBase && lookupData.scanQtyBase > 0
          ? lookupData.scanQtyBase
          : undefined;
      const boxPriceBig = lookupData.boxPricePaisa ? BigInt(lookupData.boxPricePaisa) : null;
      addVariantToCart(
        {
          variantId: v.id,
          sku: v.sku,
          designName: v.designName,
          designCode: v.designCode,
          sizeName: v.sizeName,
          colorName: v.colorName,
          unitType: v.unitType ?? 'PCS',
          unitLabel: v.unitLabel ?? 'pcs',
          allowDecimalQty: Boolean(v.allowDecimalQty),
          qtyScale: v.allowDecimalQty ? 1000 : 1,
          unitPricePaisa: BigInt(v.sellingPricePaisa),
          unitPriceDisplay: v.sellingPriceDisplay,
          unitCostPaisa: lookupData.unitCostPaisa ? BigInt(lookupData.unitCostPaisa) : null,
          unitCostDisplay: lookupData.unitCostDisplay ?? 'Unknown',
          availableQty: res.data.availableQty,
          nearestExpiryAt: lookupData.nearestExpiryAt ?? null,
          packSizeBase: v.packSizeBase ?? null,
          packUnitLabel: v.packUnitLabel ?? null,
          boxPricePaisa: boxPriceBig,
          saleUnitMode: lookupData.isBoxBarcode ? 'PACK' : 'UNIT',
        },
        scanQtyToAdd,
        false,
        lookupData.isBoxBarcode ? boxPriceBig : null,
      );
      setSearch('');
      setSearchResults([]);
    },
    [addVariantToCart],
  );

  // Live search-as-you-type (keeps POS blank until user types a name or scans barcode)
  useEffect(() => {
    const trimmed = search.trim();
    if (!trimmed) return;
    const timer = window.setTimeout(() => {
      void loadCatalog(trimmed);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [search, loadCatalog]);

  const addInventoryItemToCart = useCallback(
    (item: InventoryItem) => {
      const invExtra = item as InventoryItem & { boxPricePaisa?: string | null };
      addVariantToCart({
        variantId: item.id,
        sku: item.sku,
        designName: item.designName,
        designCode: item.designCode,
        sizeName: item.sizeName,
        colorName: item.colorName,
        unitType: item.unitType ?? 'PCS',
        unitLabel: item.unitLabel ?? 'pcs',
        allowDecimalQty: Boolean(item.allowDecimalQty),
        qtyScale: item.allowDecimalQty ? 1000 : 1,
        unitPricePaisa: BigInt(item.sellingPricePaisa),
        unitPriceDisplay: item.sellingPricePkr,
        unitCostPaisa: item.unitCostPaisa ? BigInt(item.unitCostPaisa) : null,
        unitCostDisplay: item.unitCostDisplay ?? 'Unknown',
        availableQty: item.availableQty,
        nearestExpiryAt: item.nearestExpiryAt ?? null,
        packSizeBase: item.packSizeBase ?? null,
        packUnitLabel: item.packUnitLabel ?? null,
        boxPricePaisa: invExtra.boxPricePaisa ? BigInt(invExtra.boxPricePaisa) : null,
        saleUnitMode: 'UNIT',
      });
      setSearch('');
      setSearchResults([]);
      setHighlightedSearchIdx(0);
      barcodeInputRef.current?.focus();
    },
    [addVariantToCart],
  );

  const handleUnifiedBarSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = search.trim();
    if (!raw || !window.poshak) return;

    // 1. Always check exact barcode match first (works for USB scanner AND manually typed barcodes)
    const bcRes = await window.poshak.sales.lookupBarcode({ code: raw });
    if (bcRes.ok && bcRes.data.status === 'FOUND_ACTIVE' && bcRes.data.variant) {
      const v = bcRes.data.variant as typeof bcRes.data.variant & {
        unitType?: GroceryUnitType;
        unitLabel?: string;
        allowDecimalQty?: boolean;
        qtyScale?: 1 | 1000;
        packSizeBase?: number | null;
        packUnitLabel?: string | null;
      };
      const bcData = bcRes.data as typeof bcRes.data & {
        unitCostPaisa?: string | null;
        unitCostDisplay?: string;
        nearestExpiryAt?: string | null;
        isBoxBarcode?: boolean;
        scanQtyBase?: number;
        boxPricePaisa?: string | null;
      };
      const scanQtyToAdd =
        bcData.isBoxBarcode && bcData.scanQtyBase && bcData.scanQtyBase > 0
          ? bcData.scanQtyBase
          : undefined;
      const boxPriceBig = bcData.boxPricePaisa ? BigInt(bcData.boxPricePaisa) : null;
      addVariantToCart(
        {
          variantId: v.id,
          sku: v.sku,
          designName: v.designName,
          designCode: v.designCode,
          sizeName: v.sizeName,
          colorName: v.colorName,
          unitType: v.unitType ?? 'PCS',
          unitLabel: v.unitLabel ?? 'pcs',
          allowDecimalQty: Boolean(v.allowDecimalQty),
          qtyScale: v.allowDecimalQty ? 1000 : 1,
          unitPricePaisa: BigInt(v.sellingPricePaisa),
          unitPriceDisplay: v.sellingPriceDisplay,
          unitCostPaisa: bcData.unitCostPaisa ? BigInt(bcData.unitCostPaisa) : null,
          unitCostDisplay: bcData.unitCostDisplay ?? 'Unknown',
          availableQty: bcRes.data.availableQty,
          nearestExpiryAt: bcData.nearestExpiryAt ?? null,
          packSizeBase: v.packSizeBase ?? null,
          packUnitLabel: v.packUnitLabel ?? null,
          boxPricePaisa: boxPriceBig,
          saleUnitMode: bcData.isBoxBarcode ? 'PACK' : 'UNIT',
        },
        scanQtyToAdd,
        false,
        bcData.isBoxBarcode ? boxPriceBig : null,
      );
      setSearch('');
      setSearchResults([]);
      setHighlightedSearchIdx(0);
      barcodeInputRef.current?.focus();
      return;
    }

    // 2. If user highlighted an item in the search dropdown (by name, Item #, or partial barcode), add it immediately
    if (searchResults.length > 0 && highlightedSearchIdx >= 0 && highlightedSearchIdx < searchResults.length) {
      if (searchNavigatedRef.current) {
        searchNavigatedRef.current = false;
        addInventoryItemToCart(searchResults[highlightedSearchIdx]);
        return;
      }
      const exactCode = searchResults.find(
        (item) => item.designCode.toLowerCase() === raw.toLowerCase(),
      );
      addInventoryItemToCart(exactCode ?? searchResults[highlightedSearchIdx]);
      return;
    }

    // 3. Instant Item Code / Name / Partial Barcode search (even before debounce fires!)
    const invRes = await window.poshak.inventory.list({
      limit: 20,
      search: raw,
      stockFilter: 'all',
    });
    if (invRes.ok && invRes.data.items.length > 0) {
      const exactCode = invRes.data.items.find(
        (item) =>
          item.designCode.toLowerCase() === raw.toLowerCase() ||
          item.sku.toLowerCase() === raw.toLowerCase(),
      );
      if (exactCode) {
        addInventoryItemToCart(exactCode);
        return;
      }
      if (invRes.data.items.length === 1) {
        addInventoryItemToCart(invRes.data.items[0]);
        return;
      }
      setSearchResults(invRes.data.items);
      setHighlightedSearchIdx(0);
      return;
    }

    setNotFoundQuery(raw);
  };

  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak?.groceryProducts || !defaultCategoryId) return;
    if (!qaName.trim() || !qaPricePkr.trim()) {
      setQaError('Product Name and Retail Price are required.');
      return;
    }
    setQaSaving(true);
    setQaError(null);
    try {
      const res = await window.poshak.groceryProducts.create({
        itemCode: qaItemCode.trim() || null,
        name: qaName.trim(),
        categoryId: defaultCategoryId,
        unitType: 'PCS',
        sellingPricePkr: qaPricePkr.trim(),
        barcodes: qaBarcode.trim() ? [{ code: qaBarcode.trim(), label: null }] : [],
        initialStockInput: qaStock.trim() || '1',
        initialCostPkr: qaCostPkr.trim() || null,
      });
      if (!res.ok) {
        setQaError(res.error.message);
        return;
      }
      const created = res.data;
      const qtyNum = Math.max(1, parseInt(qaStock.trim() || '1', 10) || 1);
      const parsedCost = qaCostPkr.trim() ? tryParsePkrToPaisa(qaCostPkr.trim()) : null;
      addVariantToCart({
        variantId: created.id,
        sku: created.sku,
        designName: created.name,
        designCode: created.code,
        sizeName: 'Standard',
        colorName: 'Default',
        unitType: created.unitType,
        unitLabel: created.unitLabel,
        allowDecimalQty: created.allowDecimalQty,
        qtyScale: created.qtyScale,
        unitPricePaisa: BigInt(created.sellingPricePaisa),
        unitPriceDisplay: created.sellingPricePkr,
        unitCostPaisa: parsedCost,
        unitCostDisplay: parsedCost !== null ? formatPaisaToDisplay(parsedCost) : 'Unknown',
        availableQty: qtyNum,
      });
      setQuickAddOpen(false);
      setQaItemCode('');
      setQaName('');
      setQaCostPkr('');
      setQaPricePkr('');
      setQaStock('10');
      setQaBarcode('');
      setHoldMessage(`Added "${created.name}" (${created.code}) & put it on the bill!`);
      barcodeInputRef.current?.focus();
    } finally {
      setQaSaving(false);
    }
  };

  // Safe global USB HID scanner listener (automatically ignores inputs/modals)
  useBarcodeScanner({
    enabled: !checkingOut && !notFoundQuery,
    onScan: (code) => {
      void handleBarcodeScan(code);
    },
  });

  const totals = useMemo(() => {
    let subtotal = 0n;
    let returnCreditTotal = 0n;
    let itemDiscounts = 0n;
    let totalKnownCost = 0n;
    let hasUnknownCost = false;
    for (const c of cart) {
      const effectivePrice = allowPriceOverride
        ? (tryParsePkrToPaisa(c.soldPricePkr) ?? c.unitPricePaisa)
        : c.unitPricePaisa;
      const gross = computeScaledAmountPaisa(c.quantity, effectivePrice, c.qtyScale);
      if (c.isReturn) {
        returnCreditTotal += gross;
        continue;
      }
      const disc = tryParsePkrToPaisa(c.discountPkr) ?? 0n;
      subtotal += gross > disc ? gross - disc : 0n;
      itemDiscounts += disc;
      if (c.unitCostPaisa !== null) {
        totalKnownCost += computeScaledAmountPaisa(c.quantity, c.unitCostPaisa, c.qtyScale);
      } else {
        hasUnknownCost = true;
      }
    }
    const invDisc = tryParsePkrToPaisa(invoiceDiscountPkr) ?? 0n;
    const totalDeductions = invDisc + returnCreditTotal;
    const grandTotal = subtotal > totalDeductions ? subtotal - totalDeductions : 0n;
    const totalMargin = subtotal - invDisc - totalKnownCost;
    const advApplied = selectedCustomerId ? (tryParsePkrToPaisa(advanceAppliedPkr) ?? 0n) : 0n;
    const payableAfterAdvance = grandTotal > advApplied ? grandTotal - advApplied : 0n;
    const received = tryParsePkrToPaisa(amountReceivedPkr);
    const change =
      received !== null && received >= payableAfterAdvance ? received - payableAfterAdvance : null;
    const creditDue =
      isCreditSale && received !== null && received < payableAfterAdvance
        ? payableAfterAdvance - received
        : 0n;
    return {
      subtotal,
      returnCreditTotal,
      itemDiscounts,
      invDisc,
      grandTotal,
      totalKnownCost,
      hasUnknownCost,
      totalMargin,
      advApplied,
      payableAfterAdvance,
      received,
      change,
      creditDue,
    };
  }, [cart, allowPriceOverride, invoiceDiscountPkr, amountReceivedPkr, selectedCustomerId, advanceAppliedPkr, isCreditSale]);

  const printReceiptForSale = async (saleId: string, isReprint = false) => {
    if (!window.poshak) return;
    setPrintingReceipt(true);
    setPrintMessage(null);
    try {
      const res = await window.poshak.sales.printReceipt({ saleId, isReprint });
      if (!res.ok) {
        setPrintMessage(`Sale saved, but receipt print failed: ${res.error.message}`);
        return;
      }
      if (res.data.status === 'CANCELLED') {
        setPrintMessage('Sale saved. Receipt print dialog was cancelled.');
        return;
      }
      setPrintMessage(`Receipt printed for ${res.data.invoiceNo} (${res.data.paperWidthMm}mm).`);
    } finally {
      setPrintingReceipt(false);
    }
  };

  const handleCheckout = async (andPrint: boolean, overrideAmountReceivedPkr?: string) => {
    if (!window.poshak || checkingOut) return;
    setError(null);
    setPrintMessage(null);

    if (cart.length === 0) {
      setError('Add at least one item to the cart.');
      return;
    }

    for (const c of cart) {
      if (allowPriceOverride) {
        const pCheck = validatePkrInput(c.soldPricePkr, { required: true });
        if (!pCheck.valid || (tryParsePkrToPaisa(c.soldPricePkr) ?? 0n) <= 0n) {
          setError(`Item "${c.sku}" selling price must be greater than Rs. 0.`);
          return;
        }
      }
      const dCheck = validatePkrInput(c.discountPkr, { required: false });
      if (!dCheck.valid) {
        setError(`Item "${c.sku}" discount: ${dCheck.error}`);
        return;
      }
    }

    const invDiscCheck = validatePkrInput(invoiceDiscountPkr, { required: false });
    if (!invDiscCheck.valid) {
      setError(`Invoice discount: ${invDiscCheck.error}`);
      return;
    }

    const effectiveAmountReceived = overrideAmountReceivedPkr ?? amountReceivedPkr;
    const cashInputRaw =
      isCreditSale && effectiveAmountReceived.trim() === '' ? '0' : effectiveAmountReceived;
    const cashCheck = validatePkrInput(cashInputRaw, { required: true });
    if (!cashCheck.valid) {
      setError(`Cash received: ${cashCheck.error}`);
      return;
    }

    const receivedForCheck = tryParsePkrToPaisa(cashInputRaw) ?? 0n;
    if (!isCreditSale && receivedForCheck < totals.payableAfterAdvance) {
      setError(
        `Cash received must be at least ${formatPaisaToDisplay(totals.payableAfterAdvance)}.`,
      );
      return;
    }

    const advCheck = validatePkrInput(advanceAppliedPkr, { required: false });
    if (!advCheck.valid) {
      setError(`Advance applied: ${advCheck.error}`);
      return;
    }

    const saleCartItems = cart.filter((c) => !c.isReturn);
    const returnCartItems = cart.filter((c) => c.isReturn);
    if (saleCartItems.length === 0) {
      setError(
        'Kam az kam 1 naya item bill mein add karein (exchange/adjustment ke liye), ya pure cash refund ke liye neeche Return button use karein.',
      );
      return;
    }
    if (totals.returnCreditTotal + totals.invDisc > totals.subtotal) {
      setError(
        `Returned item ki qeemat (${formatPaisaToDisplay(totals.returnCreditTotal)}) naye items ke total (${formatPaisaToDisplay(totals.subtotal)}) se zyada hai. Mazeed item add karein ya Return button use karein.`,
      );
      return;
    }

    setCheckingOut(true);
    try {
      const res = await window.poshak.sales.create({
        clientRequestId,
        allowNegativeStock: true,
        customerId: selectedCustomerId || null,
        isCreditSale: Boolean(selectedCustomerId && isCreditSale),
        advanceAppliedPkr: selectedCustomerId ? (advCheck.normalizedForIpc ?? undefined) : undefined,
        overrideCreditLimit: overrideCreditLimit || undefined,
        creditLimitOverrideReason: overrideCreditLimit ? creditLimitOverrideReason.trim() : undefined,
        invoiceDiscountPkr: invDiscCheck.normalizedForIpc ?? undefined,
        amountReceivedPkr: cashCheck.normalizedForIpc!,
        notes: notes.trim() || null,
        returnItems:
          returnCartItems.length > 0
            ? returnCartItems.map((c) => {
                const parsedSold = allowPriceOverride ? tryParsePkrToPaisa(c.soldPricePkr) : null;
                const isOverridden =
                  allowPriceOverride && parsedSold !== null && parsedSold !== c.unitPricePaisa;
                return {
                  variantId: c.variantId,
                  quantity: c.quantity,
                  unitPriceOverridePkr: isOverridden
                    ? (validatePkrInput(c.soldPricePkr, { required: true }).normalizedForIpc ?? undefined)
                    : undefined,
                };
              })
            : undefined,
        items: saleCartItems.map((c) => {
          const parsedSold = allowPriceOverride ? tryParsePkrToPaisa(c.soldPricePkr) : null;
          const isOverridden =
            allowPriceOverride && parsedSold !== null && parsedSold !== c.unitPricePaisa;
          return {
            variantId: c.variantId,
            quantity: c.quantity,
            discountPkr: validatePkrInput(c.discountPkr, { required: false }).normalizedForIpc ?? undefined,
            unitPriceOverridePkr: isOverridden
              ? (validatePkrInput(c.soldPricePkr, { required: true }).normalizedForIpc ?? undefined)
              : undefined,
          };
        }),
      });

      if (!res.ok) {
        setError(res.error.message);
        return;
      }

      const completedSale = res.data.sale;
      setLastSale(completedSale);
      setCart([]);
      setLastRescannedVariantId(null);
      setInvoiceDiscountPkr('');
      setAmountReceivedPkr('');
      setAdvanceAppliedPkr('');
      setIsCreditSale(false);
      setOverrideCreditLimit(false);
      setCreditLimitOverrideReason('');
      setNotes('');
      setClientRequestId(makeClientRequestId());
      if (selectedCustomerId && window.poshak?.customers) {
        const custRefresh = await window.poshak.customers.get({ id: selectedCustomerId });
        if (custRefresh.ok) setSelectedCustomerDetail(custRefresh.data);
      }
      await loadCatalog(search);

      if (andPrint) {
        await printReceiptForSale(completedSale.id, false);
      }
      window.setTimeout(() => {
        barcodeInputRef.current?.focus();
      }, 60);
    } finally {
      setCheckingOut(false);
    }
  };

  const handleParkCurrentBill = useCallback(async () => {
    if (!window.poshak?.heldSales || cart.length === 0 || parkingBill) return;
    setParkingBill(true);
    setError(null);
    setHoldMessage(null);
    try {
      const selectedCust = customers.find((c) => c.id === selectedCustomerId);
      const res = await window.poshak.heldSales.park({
        customerId: selectedCustomerId || null,
        customerName: selectedCust?.name ?? null,
        invoiceDiscountPkr,
        notes: notes.trim() || null,
        subtotalPaisa: totals.subtotal.toString(),
        items: cart.map((c) => ({
          variantId: c.variantId,
          sku: c.sku,
          designName: c.designName,
          designCode: c.designCode,
          sizeName: c.sizeName,
          colorName: c.colorName,
          unitType: c.unitType,
          unitLabel: c.unitLabel,
          allowDecimalQty: c.allowDecimalQty,
          qtyScale: c.qtyScale,
          unitPricePaisa: c.unitPricePaisa.toString(),
          unitPriceDisplay: c.unitPriceDisplay,
          unitCostPaisa: c.unitCostPaisa !== null ? c.unitCostPaisa.toString() : null,
          unitCostDisplay: c.unitCostDisplay,
          soldPricePkr: c.soldPricePkr,
          availableQty: c.availableQty,
          quantity: c.quantity,
          discountPkr: c.discountPkr,
          nearestExpiryAt: c.nearestExpiryAt ?? null,
        })),
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setCart([]);
      setInvoiceDiscountPkr('');
      setAmountReceivedPkr('');
      setAdvanceAppliedPkr('');
      setSelectedCustomerId('');
      setNotes('');
      setClientRequestId(makeClientRequestId());
      setHoldMessage(`Bill parked as ${res.data.holdNo} (${res.data.subtotalDisplay}). Ready for next customer!`);
      await loadHeldBills();
    } finally {
      setParkingBill(false);
    }
  }, [cart, parkingBill, customers, selectedCustomerId, invoiceDiscountPkr, notes, totals.subtotal, loadHeldBills]);

  const handleResumeHeldBill = async (held: HeldSaleRecord) => {
    if (!window.poshak?.heldSales) return;
    const restored: CartItem[] = held.items.map((raw) => ({
      variantId: String(raw.variantId ?? ''),
      sku: String(raw.sku ?? ''),
      designName: String(raw.designName ?? ''),
      designCode: String(raw.designCode ?? ''),
      sizeName: String(raw.sizeName ?? 'Standard'),
      colorName: String(raw.colorName ?? 'Default'),
      unitType: (raw.unitType as GroceryUnitType) ?? 'PCS',
      unitLabel: String(raw.unitLabel ?? 'pcs'),
      allowDecimalQty: Boolean(raw.allowDecimalQty),
      qtyScale: raw.qtyScale === 1000 ? 1000 : 1,
      unitPricePaisa: BigInt(String(raw.unitPricePaisa ?? '0')),
      unitPriceDisplay: String(raw.unitPriceDisplay ?? ''),
      unitCostPaisa: raw.unitCostPaisa ? BigInt(String(raw.unitCostPaisa)) : null,
      unitCostDisplay: String(raw.unitCostDisplay ?? 'Unknown'),
      soldPricePkr: String(raw.soldPricePkr ?? ''),
      availableQty: Number(raw.availableQty ?? 0),
      quantity: Number(raw.quantity ?? 1),
      discountPkr: String(raw.discountPkr ?? ''),
      nearestExpiryAt: (raw.nearestExpiryAt as string | null) ?? null,
    }));
    setCart(restored);
    setInvoiceDiscountPkr(held.invoiceDiscountPkr ?? '');
    setNotes(held.notes ?? '');
    setSelectedCustomerId(held.customerId ?? '');
    setClientRequestId(makeClientRequestId());
    setHeldModalOpen(false);
    setHoldMessage(`Resumed ${held.holdNo}.`);
    await window.poshak.heldSales.delete({ id: held.id });
    await loadHeldBills();
  };

  const handleDiscardHeldBill = async (id: string) => {
    if (!window.poshak?.heldSales) return;
    await window.poshak.heldSales.delete({ id });
    await loadHeldBills();
  };

  // Auto-scroll highlighted search dropdown item into view on ArrowUp/ArrowDown
  useEffect(() => {
    if (searchResults.length > 0 && highlightedSearchIdx >= 0) {
      searchItemRefs.current[highlightedSearchIdx]?.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      });
    }
  }, [highlightedSearchIdx, searchResults.length]);

  // Auto-scroll bill table to newest scanned item
  useEffect(() => {
    if (billScrollRef.current && cart.length > 0) {
      billScrollRef.current.scrollTop = billScrollRef.current.scrollHeight;
    }
  }, [cart.length]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (cashEnterTimerRef.current) clearTimeout(cashEnterTimerRef.current);
      if (f8HoldTimerRef.current) clearTimeout(f8HoldTimerRef.current);
    };
  }, []);

  // Keep latest checkout handler & payable total in a ref so Hold-F8 timer never sees stale state
  useEffect(() => {
    latestCheckoutRef.current = {
      checkout: handleCheckout,
      payableAfterAdvance: totals.payableAfterAdvance,
      canCheckout: cart.length > 0 && !checkingOut && !weightTarget,
    };
  });

  const startF8Hold = useCallback(() => {
    if (!latestCheckoutRef.current.canCheckout) return;
    if (f8HoldTimerRef.current) return;
    f8HoldFiredRef.current = false;
    setF8Holding(true);
    f8HoldTimerRef.current = setTimeout(() => {
      f8HoldTimerRef.current = null;
      f8HoldFiredRef.current = true;
      setF8Holding(false);
      if (!latestCheckoutRef.current.canCheckout) return;
      const exactPkr = paisaToEditablePkr(latestCheckoutRef.current.payableAfterAdvance);
      setAmountReceivedPkr(exactPkr);
      void latestCheckoutRef.current.checkout(true, exactPkr);
    }, 600);
  }, []);

  const releaseF8Hold = useCallback((runQuickTapIfNotHeld: boolean) => {
    setF8Holding(false);
    if (f8HoldTimerRef.current) {
      clearTimeout(f8HoldTimerRef.current);
      f8HoldTimerRef.current = null;
      if (runQuickTapIfNotHeld && !f8HoldFiredRef.current && latestCheckoutRef.current.canCheckout) {
        void latestCheckoutRef.current.checkout(true);
      }
    }
    f8HoldFiredRef.current = false;
  }, []);

  const dismissNotFoundAndFocusSearch = useCallback(() => {
    setNotFoundQuery(null);
    setSearch('');
    setSearchResults([]);
    window.setTimeout(() => {
      barcodeInputRef.current?.focus();
    }, 30);
  }, []);

  const openQuickAddFromNotFound = useCallback(() => {
    const missing = (notFoundQuery ?? '').trim();
    setNotFoundQuery(null);
    setSearch('');
    setSearchResults([]);
    setQaError(null);
    if (missing) {
      if (/^[A-Za-z0-9_-]{4,}$/.test(missing) && /\d/.test(missing)) {
        setQaBarcode(missing);
        setQaName('');
      } else {
        setQaName(missing);
        setQaBarcode('');
      }
    }
    setQuickAddOpen(true);
  }, [notFoundQuery]);

  useEffect(() => {
    if (!notFoundQuery) return;
    const t = window.setTimeout(() => {
      notFoundOkRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(t);
  }, [notFoundQuery]);

  // Keyboard shortcuts: F2 Quick Add Item, F3 Manual Qty, F4 Park Bill, F8 Confirm & Print, F9 Barcode Focus, F12 Cash Received
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (notFoundQuery) {
        if (e.key === 'F2') {
          e.preventDefault();
          openQuickAddFromNotFound();
        } else if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          dismissNotFoundAndFocusSearch();
        }
        return;
      }
      if (e.key === 'F2' && !checkingOut && !weightTarget) {
        e.preventDefault();
        setQaError(null);
        setQuickAddOpen(true);
      } else if (e.key === 'F3' && cart.length > 0 && !checkingOut && !weightTarget) {
        e.preventDefault();
        const target =
          cart.find((item) => item.variantId === selectedVariantId) ?? cart[cart.length - 1];
        if (!target) return;
        setSelectedVariantId(target.variantId);
        if (target.allowDecimalQty) {
          const effectivePrice = allowPriceOverride
            ? (tryParsePkrToPaisa(target.soldPricePkr) ?? target.unitPricePaisa)
            : target.unitPricePaisa;
          setWeightTarget({
            variantId: target.variantId,
            sku: target.sku,
            designName: target.designName,
            designCode: target.designCode,
            sizeName: target.sizeName,
            colorName: target.colorName,
            unitType: target.unitType,
            unitLabel: target.unitLabel,
            allowDecimalQty: true,
            qtyScale: 1000,
            unitPricePaisa: effectivePrice,
            unitPriceDisplay: formatPaisaToDisplay(effectivePrice),
            unitCostPaisa: target.unitCostPaisa,
            unitCostDisplay: target.unitCostDisplay,
            availableQty: target.availableQty,
            nearestExpiryAt: target.nearestExpiryAt ?? null,
            replaceExisting: true,
          });
          setWeightInput(formatQtyNumber(target.quantity, 1000));
          setAmountInputPkr('');
          setWeightError(null);
        } else {
          const input = qtyInputRefs.current[target.variantId];
          if (input) {
            input.focus();
            input.select();
          }
        }
      } else if (e.key === 'F4' && cart.length > 0 && !checkingOut && !weightTarget) {
        e.preventDefault();
        void handleParkCurrentBill();
      } else if (e.key === 'F8' && cart.length > 0 && !checkingOut && !weightTarget) {
        e.preventDefault();
        if (e.repeat) return;
        startF8Hold();
      } else if (e.key === 'F9') {
        e.preventDefault();
        barcodeInputRef.current?.focus();
      } else if (e.key === 'F12') {
        e.preventDefault();
        cashReceivedInputRef.current?.focus();
        cashReceivedInputRef.current?.select();
      } else if (
        cart.length > 0 &&
        !weightTarget &&
        !quickAddOpen &&
        !heldModalOpen &&
        (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      ) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        e.preventDefault();
        const curIdx = Math.max(0, cart.findIndex((c) => c.variantId === selectedVariantId));
        if (e.key === 'ArrowDown') {
          const nextIdx = Math.min(cart.length - 1, curIdx + 1);
          setSelectedVariantId(cart[nextIdx].variantId);
          if (!focusTableCell(nextIdx, 1)) focusTableCell(nextIdx, 0);
        } else if (e.key === 'ArrowUp') {
          const nextIdx = Math.max(0, curIdx - 1);
          setSelectedVariantId(cart[nextIdx].variantId);
          if (!focusTableCell(nextIdx, 1)) focusTableCell(nextIdx, 0);
        } else if (e.key === 'ArrowRight') {
          setSelectedVariantId(cart[curIdx].variantId);
          focusTableCell(curIdx, 0);
        } else if (e.key === 'ArrowLeft') {
          setSelectedVariantId(cart[curIdx].variantId);
          focusTableCell(curIdx, 5);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'F8') {
        e.preventDefault();
        releaseF8Hold(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [cart, selectedVariantId, allowPriceOverride, checkingOut, weightTarget, quickAddOpen, heldModalOpen, notFoundQuery, handleParkCurrentBill, focusTableCell, dismissNotFoundAndFocusSearch, openQuickAddFromNotFound, startF8Hold, releaseF8Hold]);

  const handleConfirmWeightEntry = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!weightTarget) return;
    setWeightError(null);

    let finalQtyBase: number | null;
    if (amountInputPkr.trim() !== '') {
      const targetPaisa = tryParsePkrToPaisa(amountInputPkr);
      if (!targetPaisa || targetPaisa <= 0n) {
        setWeightError('Enter a valid positive amount in PKR (e.g. 200).');
        return;
      }
      const calc = computeAmountToWeightBase(targetPaisa, weightTarget.unitPricePaisa, weightTarget.qtyScale);
      if (!calc) {
        setWeightError('Could not calculate weight for this amount.');
        return;
      }
      finalQtyBase = calc.qtyBase;
    } else {
      finalQtyBase = tryParseQtyInputToBase(weightInput, weightTarget.qtyScale);
      if (!finalQtyBase) {
        setWeightError(`Enter a valid weight in ${weightTarget.unitLabel} (e.g. 0.5, 1.25).`);
        return;
      }
    }

    addVariantToCart(weightTarget, finalQtyBase, Boolean(weightTarget.replaceExisting));
    setWeightTarget(null);
  };

  const todayFormatted = useMemo(
    () =>
      new Date().toLocaleDateString('en-GB', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
    [],
  );

  const [tableViewportHeight, setTableViewportHeight] = useState(360);

  useEffect(() => {
    const el = billScrollRef.current;
    if (!el) return;
    const update = () => setTableViewportHeight(el.clientHeight);
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, []);

  const blankFillerRows = Math.max(
    0,
    Math.floor((tableViewportHeight - 34 - cart.length * 38) / 29),
  );

  return (
    <div className="pos-counter-viewport pos-register-shell">
      {/* Top Classic POS Register Bar: Scan/Search + Customer + Date/Items */}
      <div className="pos-reg-top">
        <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
          <form
            onSubmit={(e) => void handleUnifiedBarSubmit(e)}
            style={{ position: 'relative', flex: '2 1 340px', display: 'flex', gap: 6, alignItems: 'end' }}
          >
            <div style={{ position: 'relative', flex: 1 }}>
              <label className="pos-reg-label">Scan Barcode / Item # / Product Name (F9)</label>
              <div style={{ position: 'relative' }}>
                <Search
                  size={15}
                  style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: '#0f5c5c',
                    pointerEvents: 'none',
                  }}
                />
                <input
                  ref={barcodeInputRef}
                  autoFocus
                  className="input"
                  style={{
                    paddingLeft: 32,
                    paddingTop: 7,
                    paddingBottom: 7,
                    fontSize: 14,
                    fontWeight: 700,
                    borderColor: '#0f5c5c',
                    background: '#ffffff',
                  }}
                  placeholder="Scan barcode, type barcode, Item # (e.g. 267), or name..."
                  value={search}
                  onChange={(e) => {
                    const val = e.target.value;
                    searchNavigatedRef.current = false;
                    setSearch(val);
                    setHighlightedSearchIdx(0);
                    if (!val.trim()) setSearchResults([]);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      if (searchResults.length > 0) {
                        e.preventDefault();
                        searchNavigatedRef.current = true;
                        setHighlightedSearchIdx((prev) =>
                          prev + 1 < searchResults.length ? prev + 1 : 0,
                        );
                      } else if (!search.trim() && cart.length > 0) {
                        e.preventDefault();
                        setSelectedVariantId(cart[0].variantId);
                        if (!focusTableCell(0, 1)) focusTableCell(0, 0);
                      }
                    } else if (e.key === 'ArrowUp' && searchResults.length > 0) {
                      e.preventDefault();
                      searchNavigatedRef.current = true;
                      setHighlightedSearchIdx((prev) =>
                        prev - 1 >= 0 ? prev - 1 : searchResults.length - 1,
                      );
                    } else if (
                      e.key === 'Enter' &&
                      searchNavigatedRef.current &&
                      searchResults.length > 0 &&
                      highlightedSearchIdx >= 0 &&
                      highlightedSearchIdx < searchResults.length
                    ) {
                      e.preventDefault();
                      searchNavigatedRef.current = false;
                      addInventoryItemToCart(searchResults[highlightedSearchIdx]);
                    } else if (e.key === 'Escape') {
                      searchNavigatedRef.current = false;
                      setSearch('');
                      setSearchResults([]);
                    }
                  }}
                />

                {/* Search Results Dropdown — ONLY appears when typing a search term! */}
                {search.trim().length > 0 && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      marginTop: 4,
                      background: '#ffffff',
                      border: '1.5px solid #0f5c5c',
                      borderRadius: 6,
                      boxShadow: '0 14px 32px rgba(15, 23, 42, 0.18)',
                      zIndex: 40,
                      maxHeight: 280,
                      overflowY: 'auto',
                    }}
                  >
                    {searching ? (
                      <div style={{ padding: 12, fontSize: 13, color: 'var(--text-muted)' }}>
                        Searching...
                      </div>
                    ) : searchResults.length === 0 ? (
                      <div style={{ padding: 12, fontSize: 13, color: 'var(--text-muted)' }}>
                        No in-stock products found for &ldquo;{search.trim()}&rdquo;. Press Enter if scanning a barcode.
                      </div>
                    ) : (
                      searchResults.map((item, sIdx) => (
                        <button
                          key={item.id}
                          ref={(el) => {
                            searchItemRefs.current[sIdx] = el;
                          }}
                          type="button"
                          onMouseEnter={() => {
                            searchNavigatedRef.current = true;
                            setHighlightedSearchIdx(sIdx);
                          }}
                          onClick={() => {
                            searchNavigatedRef.current = false;
                            addInventoryItemToCart(item);
                          }}
                          style={{
                            width: '100%',
                            border: 'none',
                            borderBottom: '1px solid #e2e8f0',
                            borderLeft: sIdx === highlightedSearchIdx ? '4px solid #15803d' : '4px solid transparent',
                            background: sIdx === highlightedSearchIdx ? '#bbf7d0' : '#ffffff',
                            padding: '8px 12px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            cursor: 'pointer',
                            textAlign: 'left',
                            fontFamily: 'inherit',
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 13.5, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span
                                className="mono"
                                style={{
                                  fontSize: 11,
                                  padding: '1px 6px',
                                  borderRadius: 4,
                                  background: '#e0f2fe',
                                  color: '#0369a1',
                                  fontWeight: 700,
                                }}
                              >
                                {item.designCode}
                              </span>
                              <span>
                                {item.designName}
                                {item.brand ? ` (${item.brand})` : ''}
                              </span>
                            </div>
                            <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                              Cost: <strong style={{ color: '#b45309' }}>{item.unitCostDisplay ?? '—'}</strong> · Stock:{' '}
                              <strong style={{ color: item.availableQty <= 0 ? '#b91c1c' : '#0f766e' }}>
                                {item.availableQtyDisplay ?? `${item.availableQty} pcs`}
                              </strong>
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <strong style={{ color: '#1d4ed8', fontSize: 14 }}>
                              {item.sellingPricePkr}/{item.unitLabel ?? 'pcs'}
                            </strong>
                            <Badge variant="success">+ Add</Badge>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ padding: '7px 14px', background: '#0f5c5c', borderColor: '#0f5c5c' }}
              disabled={!search.trim()}
            >
              <ScanBarcode size={15} />
              Add
            </button>
          </form>

          <div style={{ flex: '1 1 200px' }}>
            <label className="pos-reg-label">Client / Udhaar</label>
            <select
              className="input"
              style={{ padding: '7px 9px', fontSize: 13, fontWeight: 600, background: '#ffffff' }}
              value={selectedCustomerId}
              onChange={(e) => {
                setClientRequestId(makeClientRequestId());
                setSelectedCustomerId(e.target.value);
              }}
            >
              <option value="">Walk-in Customer (Cash)</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customerCode} · {c.name} {c.phone ? `(${c.phone})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="pos-reg-statbox">
            <label className="pos-reg-label">Items</label>
            <div className="pos-reg-statval tabular-nums">{cart.length}</div>
          </div>

          <div className="pos-reg-statbox" style={{ minWidth: 132 }}>
            <label className="pos-reg-label">Today</label>
            <div className="pos-reg-statval">{todayFormatted}</div>
          </div>

          <div className="pos-reg-statbox" style={{ minWidth: 66 }}>
            <label className="pos-reg-label">Counter</label>
            <div className="pos-reg-statval tabular-nums">1</div>
          </div>
        </div>

        {/* Customer Udhaar / Advance Details (only visible when a customer is selected) */}
        {selectedCustomerDetail && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', fontSize: 12, paddingTop: 6, borderTop: '1px solid #cbd5e1', marginTop: 6 }}>
            <span style={{ color: '#334155' }}>
              Due: <strong style={{ color: '#b91c1c' }}>{selectedCustomerDetail.totalInvoiceDueDisplay}</strong>
            </span>
            <span style={{ color: '#334155' }}>
              Advance: <strong style={{ color: '#15803d' }}>{selectedCustomerDetail.paymentAdvanceAvailableDisplay}</strong>
            </span>
            <label style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontWeight: 700, color: '#0f5c5c' }}>
              <input
                type="checkbox"
                checked={isCreditSale}
                onChange={(e) => {
                  setClientRequestId(makeClientRequestId());
                  setIsCreditSale(e.target.checked);
                }}
              />
              Credit / Udhaar Sale
            </label>
            {BigInt(selectedCustomerDetail.paymentAdvanceAvailablePaisa) > 0n && (
              <div style={{ width: 135 }}>
                <CurrencyInput
                  label=""
                  compact
                  placeholder="Apply Advance"
                  value={advanceAppliedPkr}
                  required={false}
                  onChange={(val) => {
                    setClientRequestId(makeClientRequestId());
                    setAdvanceAppliedPkr(val);
                  }}
                />
              </div>
            )}
            {selectedCustomerDetail.creditLimitPaisa !== null &&
              totals.creditDue > 0n &&
              BigInt(selectedCustomerDetail.totalInvoiceDuePaisa) + totals.creditDue >
                BigInt(selectedCustomerDetail.creditLimitPaisa) && (
                <div className="alert alert-error" style={{ padding: '3px 8px', marginBottom: 0, display: 'flex', gap: 8, alignItems: 'center', fontSize: 11.5 }}>
                  <span>Limit ({selectedCustomerDetail.creditLimitDisplay}) exceeded.</span>
                  <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={overrideCreditLimit}
                      onChange={(e) => setOverrideCreditLimit(e.target.checked)}
                    />
                    Override
                  </label>
                  {overrideCreditLimit && (
                    <input
                      className="input"
                      style={{ padding: '2px 6px', fontSize: 11.5, width: 130 }}
                      placeholder="Reason..."
                      value={creditLimitOverrideReason}
                      onChange={(e) => setCreditLimitOverrideReason(e.target.value)}
                    />
                  )}
                </div>
              )}
          </div>
        )}

        {/* Optional Compact Quick-Tap Strip ONLY for loose items flagged as Quick-Tap */}
        {quickTapItems.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
            <span style={{ fontSize: 11.5, fontWeight: 700, color: '#0f5c5c', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Zap size={12} /> Loose Quick-Tap:
            </span>
            {quickTapItems.map((qt) => (
              <button
                key={qt.id}
                type="button"
                className="btn"
                style={{
                  padding: '3px 8px',
                  fontSize: 11.5,
                  background: '#ffffff',
                  borderColor: '#94a3b8',
                  color: '#0f172a',
                  fontWeight: 600,
                }}
                onClick={() =>
                  addVariantToCart({
                    variantId: qt.id,
                    sku: qt.sku,
                    designName: qt.designName,
                    designCode: qt.designCode,
                    sizeName: qt.sizeName,
                    colorName: qt.colorName,
                    unitType: qt.unitType ?? 'PCS',
                    unitLabel: qt.unitLabel ?? 'pcs',
                    allowDecimalQty: Boolean(qt.allowDecimalQty),
                    qtyScale: qt.allowDecimalQty ? 1000 : 1,
                    unitPricePaisa: BigInt(qt.sellingPricePaisa),
                    unitPriceDisplay: qt.sellingPricePkr,
                    unitCostPaisa: qt.unitCostPaisa ? BigInt(qt.unitCostPaisa) : null,
                    unitCostDisplay: qt.unitCostDisplay ?? 'Unknown',
                    availableQty: qt.availableQty,
                    nearestExpiryAt: qt.nearestExpiryAt ?? null,
                  })
                }
              >
                {qt.allowDecimalQty && <Scale size={11} />}
                <span>{qt.designName}</span>
                <span style={{ opacity: 0.75, fontSize: 11 }}>
                  ({qt.sellingPricePkr}/{qt.unitLabel ?? 'pcs'})
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 0, padding: '5px 10px', fontSize: 12.5, flexShrink: 0, borderRadius: 0 }}>{error}</div>}
      {holdMessage && <div className="alert alert-success" style={{ marginBottom: 0, padding: '5px 10px', fontSize: 12.5, flexShrink: 0, borderRadius: 0 }}>{holdMessage}</div>}
      {lastSale && (
        <div className="alert alert-success" style={{ marginBottom: 0, padding: '5px 10px', fontSize: 12.5, flexShrink: 0, borderRadius: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <strong>Bill Complete: {lastSale.invoiceNo}</strong> · Total {lastSale.grandTotalDisplay} · Change{' '}
            <strong>{lastSale.payments[0]?.changeReturnedDisplay ?? 'Rs 0'}</strong>
            {printMessage && <span style={{ marginLeft: 10, fontSize: 12 }}>({printMessage})</span>}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '4px 10px', fontSize: 12 }}
            disabled={printingReceipt}
            onClick={() => void printReceiptForSale(lastSale.id, true)}
          >
            <Printer size={13} />
            {printingReceipt ? 'Printing...' : 'Reprint Receipt'}
          </button>
        </div>
      )}

      {/* Middle: Full-Page Classic Register Sheet Grid (with ruled empty rows!) */}
      <div className="pos-bill-full">
        <div ref={billScrollRef} className="pos-bill-scroll">
          <table className="pos-bill-table">
              <thead>
                <tr>
                  <th style={{ textAlign: 'center', width: 36 }}>#</th>
                  <th style={{ textAlign: 'right', width: 74, background: '#92400e' }}>Cost</th>
                  <th style={{ width: 78 }}>Item No</th>
                  <th>Item Name</th>
                  <th style={{ width: 196, textAlign: 'center' }}>Qty / Unit</th>
                  <th style={{ width: 78, textAlign: 'right', background: '#1e40af' }}>Retail</th>
                  <th style={{ textAlign: 'right', width: 88, background: '#0f172a' }}>Ext Price</th>
                  <th style={{ textAlign: 'right', width: 82, background: '#0f766e' }}>Avail</th>
                  <th style={{ width: 68, textAlign: 'right', background: '#9f1239' }}>Disc</th>
                  <th style={{ textAlign: 'right', width: 76, background: '#15803d' }}>Margin</th>
                  <th style={{ textAlign: 'center', width: 36 }}>Del</th>
                </tr>
              </thead>
              <tbody>
                {cart.map((c, idx) => {
                  const effectivePrice = allowPriceOverride
                    ? (tryParsePkrToPaisa(c.soldPricePkr) ?? c.unitPricePaisa)
                    : c.unitPricePaisa;
                  const discPaisa = tryParsePkrToPaisa(c.discountPkr) ?? 0n;
                  const lineGross = computeScaledAmountPaisa(c.quantity, effectivePrice, c.qtyScale);
                  const lineNet = lineGross > discPaisa ? lineGross - discPaisa : 0n;
                  const lineCost =
                    c.unitCostPaisa !== null
                      ? computeScaledAmountPaisa(c.quantity, c.unitCostPaisa, c.qtyScale)
                      : null;
                  const lineMargin = lineCost !== null ? lineNet - lineCost : null;

                  const isSelectedRow =
                    selectedVariantId === c.variantId ||
                    (!selectedVariantId && idx === cart.length - 1);

                  const hasPack = Boolean(c.packSizeBase && c.packSizeBase > 1);
                  const packSize = c.packSizeBase && c.packSizeBase > 1 ? c.packSizeBase : 1;
                  const halfPackSize =
                    hasPack && packSize >= 2 && packSize % 2 === 0 ? packSize / 2 : null;
                  const isHalfPackMode = Boolean(halfPackSize) && c.saleUnitMode === 'HALF_PACK';
                  const isPackMode = hasPack && c.saleUnitMode === 'PACK';
                  const activeUnitMult =
                    isHalfPackMode && halfPackSize ? halfPackSize : isPackMode ? packSize : 1;
                  const displayQtyNum =
                    activeUnitMult > 1
                      ? Math.max(1, Math.round(c.quantity / activeUnitMult))
                      : c.quantity;

                  const calcPackUnitPaisa = (): bigint => {
                    if (c.boxPricePaisa && c.boxPricePaisa > 0n && packSize > 1) {
                      return (c.boxPricePaisa + BigInt(packSize) / 2n) / BigInt(packSize);
                    }
                    return c.unitPricePaisa;
                  };

                  const displayRetailPkr =
                    activeUnitMult > 1
                      ? paisaToEditablePkr(effectivePrice * BigInt(activeUnitMult))
                      : c.soldPricePkr;

                  const isMultiQty = c.allowDecimalQty ? c.quantity > c.qtyScale : displayQtyNum > 1;
                  const isJustRescanned = lastRescannedVariantId === c.variantId;

                  return (
                    <tr
                      key={c.variantId}
                      ref={(el) => {
                        billRowRefs.current[c.variantId] = el;
                      }}
                      onClick={() => setSelectedVariantId(c.variantId)}
                      className={isSelectedRow ? 'pos-bill-row-active' : undefined}
                    >
                      <td className="tabular-nums" style={{ textAlign: 'center', whiteSpace: 'nowrap', fontWeight: 700, color: '#14532d', fontSize: 12 }}>
                        {idx + 1})
                      </td>
                      <td
                        className="tabular-nums"
                        style={{
                          textAlign: 'right',
                          whiteSpace: 'nowrap',
                          background: '#fffbeb',
                          fontWeight: 700,
                          fontSize: 12.5,
                          color: c.unitCostPaisa !== null ? '#92400e' : 'var(--text-muted)',
                        }}
                      >
                        {c.unitCostPaisa !== null ? formatPaisaPlain(c.unitCostPaisa) : '—'}
                      </td>
                      <td className="mono tabular-nums" style={{ fontSize: 11.5, fontWeight: 700, whiteSpace: 'nowrap', color: '#0369a1' }}>
                        {c.designCode}
                      </td>
                      <td
                        style={
                          c.isReturn
                            ? {
                                background: '#fef2f2',
                                boxShadow: 'inset 4px 0 0 #dc2626',
                              }
                            : isJustRescanned
                              ? {
                                  background: '#dbeafe',
                                  boxShadow: 'inset 4px 0 0 #2563eb',
                                }
                              : undefined
                        }
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <span
                            style={{
                              fontWeight: c.isReturn || isJustRescanned ? 900 : 700,
                              fontSize: isJustRescanned ? 13.5 : 13,
                              color: c.isReturn ? '#b91c1c' : isJustRescanned ? '#1d4ed8' : '#0f172a',
                            }}
                          >
                            {c.designName}
                          </span>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                            {isJustRescanned && !c.isReturn && (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 800,
                                  padding: '1px 6px',
                                  borderRadius: 999,
                                  background: '#2563eb',
                                  color: '#ffffff',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                + ADDED
                              </span>
                            )}
                            <button
                              type="button"
                              title={
                                c.isReturn
                                  ? 'Wapas Normal Sale Item banayein'
                                  : 'Customer Return (-) mark karein (bill se minus + stock mein wapas add)'
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                setClientRequestId(makeClientRequestId());
                                setCart((prev) =>
                                  prev.map((item) =>
                                    item.variantId === c.variantId
                                      ? { ...item, isReturn: !item.isReturn, discountPkr: '' }
                                      : item,
                                  ),
                                );
                              }}
                              style={{
                                fontSize: 10.5,
                                fontWeight: 800,
                                padding: '2px 6px',
                                borderRadius: 4,
                                border: c.isReturn ? '1px solid #dc2626' : '1px solid #cbd5e1',
                                background: c.isReturn ? '#dc2626' : '#f8fafc',
                                color: c.isReturn ? '#ffffff' : '#64748b',
                                cursor: 'pointer',
                                whiteSpace: 'nowrap',
                                fontFamily: 'inherit',
                              }}
                            >
                              {c.isReturn ? 'RETURN (-)' : '↩ Ret'}
                            </button>
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '4px 6px', background: isMultiQty ? '#fef9c3' : undefined }}>
                        {c.allowDecimalQty ? (
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '24px 50px 24px 1fr',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '3px 0', width: 24, justifyContent: 'center' }}
                              onClick={() => {
                                setClientRequestId(makeClientRequestId());
                                setQtyDrafts((prev) => {
                                  if (!(c.variantId in prev)) return prev;
                                  const next = { ...prev };
                                  delete next[c.variantId];
                                  return next;
                                });
                                setCart((prev) =>
                                  prev
                                    .map((item) =>
                                      item.variantId === c.variantId
                                        ? { ...item, quantity: item.quantity - 500 }
                                        : item,
                                    )
                                    .filter((item) => item.quantity > 0),
                                );
                              }}
                            >
                              <Minus size={11} />
                            </button>
                            <input
                              ref={(el) => {
                                qtyInputRefs.current[c.variantId] = el;
                                cellInputRefs.current[`${idx}:1`] = el;
                              }}
                              type="text"
                              inputMode="decimal"
                              aria-label={`Weight/Quantity for ${c.designName}`}
                              value={qtyDrafts[c.variantId] ?? formatQtyNumber(c.quantity, 1000)}
                              onFocus={(e) => {
                                setSelectedVariantId(c.variantId);
                                e.currentTarget.select();
                              }}
                              onChange={(e) => {
                                const cleaned = e.target.value.replace(/[^0-9.]/g, '');
                                const parts = cleaned.split('.');
                                const normalizedDraft =
                                  parts.length > 2
                                    ? `${parts[0]}.${parts.slice(1).join('').slice(0, 3)}`
                                    : parts.length === 2
                                      ? `${parts[0]}.${parts[1].slice(0, 3)}`
                                      : cleaned;
                                setQtyDrafts((prev) => ({
                                  ...prev,
                                  [c.variantId]: normalizedDraft,
                                }));
                                if (!normalizedDraft || normalizedDraft === '.') return;
                                const parseable = normalizedDraft.startsWith('.')
                                  ? `0${normalizedDraft}`
                                  : normalizedDraft.endsWith('.')
                                    ? normalizedDraft.slice(0, -1)
                                    : normalizedDraft;
                                const parsedBase = tryParseQtyInputToBase(parseable, 1000);
                                if (!parsedBase || parsedBase <= 0) return;
                                setError(null);
                                setClientRequestId(makeClientRequestId());
                                setCart((prev) =>
                                  prev.map((item) =>
                                    item.variantId === c.variantId
                                      ? { ...item, quantity: parsedBase }
                                      : item,
                                  ),
                                );
                              }}
                              onBlur={() => {
                                setQtyDrafts((prev) => {
                                  if (!(c.variantId in prev)) return prev;
                                  const next = { ...prev };
                                  delete next[c.variantId];
                                  return next;
                                });
                              }}
                              onKeyDown={(e) => {
                                handleCellArrowNav(e, idx, 1);
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  setQtyDrafts((prev) => {
                                    if (!(c.variantId in prev)) return prev;
                                    const next = { ...prev };
                                    delete next[c.variantId];
                                    return next;
                                  });
                                  barcodeInputRef.current?.focus();
                                }
                              }}
                              className="tabular-nums"
                              style={{
                                width: '100%',
                                textAlign: 'center',
                                fontWeight: isMultiQty ? 900 : 700,
                                fontSize: isMultiQty ? 14 : 13,
                                padding: '3px 2px',
                                border: isMultiQty
                                  ? '2px solid #ea580c'
                                  : '1px solid var(--border-strong)',
                                borderRadius: 4,
                                background: isMultiQty ? '#fde047' : '#ffffff',
                                color: isMultiQty ? '#7c2d12' : '#0f172a',
                                fontFamily: 'inherit',
                              }}
                            />
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '3px 0', width: 24, justifyContent: 'center' }}
                              onClick={() => {
                                setClientRequestId(makeClientRequestId());
                                setQtyDrafts((prev) => {
                                  if (!(c.variantId in prev)) return prev;
                                  const next = { ...prev };
                                  delete next[c.variantId];
                                  return next;
                                });
                                setCart((prev) =>
                                  prev.map((item) =>
                                    item.variantId === c.variantId
                                      ? { ...item, quantity: item.quantity + 500 }
                                      : item,
                                  ),
                                );
                              }}
                            >
                              <Plus size={11} />
                            </button>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 4,
                                paddingLeft: 4,
                                minWidth: 0,
                              }}
                            >
                              <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>
                                {c.unitLabel}
                              </span>
                              <button
                                type="button"
                                className="btn"
                                title="Rs. se wazan nikalna (F3)"
                                style={{ padding: '3px 5px', flexShrink: 0 }}
                                onClick={() => {
                                  setWeightTarget({
                                    variantId: c.variantId,
                                    sku: c.sku,
                                    designName: c.designName,
                                    designCode: c.designCode,
                                    sizeName: c.sizeName,
                                    colorName: c.colorName,
                                    unitType: c.unitType,
                                    unitLabel: c.unitLabel,
                                    allowDecimalQty: true,
                                    qtyScale: 1000,
                                    unitPricePaisa: effectivePrice,
                                    unitPriceDisplay: formatPaisaToDisplay(effectivePrice),
                                    unitCostPaisa: c.unitCostPaisa,
                                    unitCostDisplay: c.unitCostDisplay,
                                    availableQty: c.availableQty,
                                    nearestExpiryAt: c.nearestExpiryAt ?? null,
                                    replaceExisting: true,
                                  });
                                  setWeightInput(formatQtyNumber(c.quantity, 1000));
                                  setAmountInputPkr('');
                                  setWeightError(null);
                                }}
                              >
                                <Scale size={12} />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: '24px 50px 24px 1fr',
                              alignItems: 'center',
                              gap: 4,
                            }}
                          >
                              <button
                                type="button"
                                className="btn"
                                style={{ padding: '3px 0', width: 24, justifyContent: 'center' }}
                                onClick={() => {
                                  setClientRequestId(makeClientRequestId());
                                  setQtyDrafts((prev) => {
                                    if (!(c.variantId in prev)) return prev;
                                    const next = { ...prev };
                                    delete next[c.variantId];
                                    return next;
                                  });
                                  setCart((prev) =>
                                    prev
                                      .map((item) => {
                                        if (item.variantId !== c.variantId) return item;
                                        if (activeUnitMult > 1) {
                                          const nextPacks = displayQtyNum - 1;
                                          if (nextPacks <= 0) return { ...item, quantity: 0 };
                                          return {
                                            ...item,
                                            quantity: nextPacks * activeUnitMult,
                                          };
                                        }
                                        return { ...item, quantity: item.quantity - 1 };
                                      })
                                      .filter((item) => item.quantity > 0),
                                  );
                                }}
                              >
                                <Minus size={11} />
                              </button>
                              <input
                                ref={(el) => {
                                  qtyInputRefs.current[c.variantId] = el;
                                  cellInputRefs.current[`${idx}:1`] = el;
                                }}
                                type="text"
                                inputMode="numeric"
                                aria-label={`Quantity for ${c.designName}`}
                                value={qtyDrafts[c.variantId] ?? String(displayQtyNum)}
                                onFocus={(e) => {
                                  setSelectedVariantId(c.variantId);
                                  e.currentTarget.select();
                                }}
                                onChange={(e) => {
                                  const raw = e.target.value.replace(/[^\d]/g, '');
                                  setQtyDrafts((prev) => ({ ...prev, [c.variantId]: raw }));
                                  if (raw === '') return;
                                  const parsed = parseInt(raw, 10);
                                  if (!Number.isFinite(parsed) || parsed <= 0) return;
                                  if (activeUnitMult > 1) {
                                    const targetBase = parsed * activeUnitMult;
                                    setError(null);
                                    setClientRequestId(makeClientRequestId());
                                    setCart((prev) =>
                                      prev.map((item) =>
                                        item.variantId === c.variantId
                                          ? {
                                              ...item,
                                              quantity: targetBase,
                                            }
                                          : item,
                                      ),
                                    );
                                    return;
                                  }
                                  setError(null);
                                  setClientRequestId(makeClientRequestId());
                                  setCart((prev) =>
                                    prev.map((item) =>
                                      item.variantId === c.variantId ? { ...item, quantity: parsed } : item,
                                    ),
                                  );
                                }}
                                onBlur={() => {
                                  setQtyDrafts((prev) => {
                                    if (!(c.variantId in prev)) return prev;
                                    const next = { ...prev };
                                    delete next[c.variantId];
                                    return next;
                                  });
                                }}
                                onKeyDown={(e) => {
                                  handleCellArrowNav(e, idx, 1);
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    setQtyDrafts((prev) => {
                                      if (!(c.variantId in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[c.variantId];
                                      return next;
                                    });
                                    barcodeInputRef.current?.focus();
                                  }
                                }}
                                className="tabular-nums"
                                style={{
                                  width: '100%',
                                  textAlign: 'center',
                                  fontWeight: isMultiQty ? 900 : 700,
                                  fontSize: isMultiQty ? 14 : 13,
                                  padding: '3px 2px',
                                  border: isMultiQty ? '2px solid #ea580c' : '1px solid var(--border-strong)',
                                  borderRadius: 4,
                                  background: isMultiQty ? '#fde047' : '#ffffff',
                                  color: isMultiQty ? '#7c2d12' : '#0f172a',
                                  fontFamily: 'inherit',
                                }}
                              />
                              <button
                                type="button"
                                className="btn"
                                style={{ padding: '3px 0', width: 24, justifyContent: 'center' }}
                                onClick={() => {
                                  setClientRequestId(makeClientRequestId());
                                  setQtyDrafts((prev) => {
                                    if (!(c.variantId in prev)) return prev;
                                    const next = { ...prev };
                                    delete next[c.variantId];
                                    return next;
                                  });
                                  setCart((prev) =>
                                    prev.map((item) => {
                                      if (item.variantId !== c.variantId) return item;
                                      if (activeUnitMult > 1) {
                                        const nextPacks = displayQtyNum + 1;
                                        return {
                                          ...item,
                                          quantity: nextPacks * activeUnitMult,
                                        };
                                      }
                                      return {
                                        ...item,
                                        quantity: item.quantity + 1,
                                      };
                                    }),
                                  );
                                }}
                              >
                                <Plus size={11} />
                              </button>
                              {hasPack ? (
                                <select
                                  aria-label={`Unit for ${c.designName}`}
                                  value={isHalfPackMode ? 'HALF_PACK' : isPackMode ? 'PACK' : 'UNIT'}
                                  onChange={(e) => {
                                    const nextMode = e.target.value as 'UNIT' | 'PACK' | 'HALF_PACK';
                                    setQtyDrafts((prev) => {
                                      if (!(c.variantId in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[c.variantId];
                                      return next;
                                    });
                                    setPackRateDrafts((prev) => {
                                      if (!(c.variantId in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[c.variantId];
                                      return next;
                                    });
                                    setExtPriceDrafts((prev) => {
                                      if (!(c.variantId in prev)) return prev;
                                      const next = { ...prev };
                                      delete next[c.variantId];
                                      return next;
                                    });
                                    if (nextMode === 'PACK' || nextMode === 'HALF_PACK') {
                                      const neededQty =
                                        nextMode === 'HALF_PACK' && halfPackSize
                                          ? halfPackSize
                                          : packSize;
                                      const packUnitPaisa = calcPackUnitPaisa();
                                      setError(null);
                                      setClientRequestId(makeClientRequestId());
                                      setCart((prev) =>
                                        prev.map((item) =>
                                          item.variantId === c.variantId
                                            ? {
                                                ...item,
                                                saleUnitMode: nextMode,
                                                quantity: neededQty,
                                                soldPricePkr: paisaToEditablePkr(packUnitPaisa),
                                                discountPkr: '',
                                              }
                                            : item,
                                        ),
                                      );
                                    } else {
                                      setError(null);
                                      setClientRequestId(makeClientRequestId());
                                      setCart((prev) =>
                                        prev.map((item) =>
                                          item.variantId === c.variantId
                                            ? {
                                                ...item,
                                                saleUnitMode: 'UNIT',
                                                quantity: 1,
                                                soldPricePkr: paisaToEditablePkr(item.unitPricePaisa),
                                                discountPkr: '',
                                              }
                                            : item,
                                        ),
                                      );
                                    }
                                  }}
                                  style={{
                                    width: '100%',
                                    padding: '3px 4px',
                                    fontSize: 11.5,
                                    fontWeight: 700,
                                    borderRadius: 4,
                                    border: `1px solid ${activeUnitMult > 1 ? '#d97706' : '#94a3b8'}`,
                                    background: activeUnitMult > 1 ? '#fffbeb' : '#f8fafc',
                                    color: activeUnitMult > 1 ? '#92400e' : '#0f172a',
                                    cursor: 'pointer',
                                    fontFamily: 'inherit',
                                  }}
                                >
                                  <option value="UNIT">{c.unitLabel}</option>
                                  {halfPackSize !== null && (
                                    <option value="HALF_PACK">
                                      ½ {c.packUnitLabel || 'Box'} ({halfPackSize})
                                    </option>
                                  )}
                                  <option value="PACK">
                                    {c.packUnitLabel || 'Box'} ({packSize})
                                  </option>
                                </select>
                              ) : (
                                <span style={{ fontSize: 12, fontWeight: 700, color: '#334155', paddingLeft: 4 }}>
                                  {c.unitLabel}
                                </span>
                              )}
                            </div>
                        )}
                      </td>
                      <td style={{ background: '#eff6ff' }}>
                        {allowPriceOverride ? (
                          <CurrencyInput
                            inputRef={(el) => {
                              cellInputRefs.current[`${idx}:2`] = el;
                            }}
                            label=""
                            compact
                            value={
                              activeUnitMult > 1
                                ? (packRateDrafts[c.variantId] ?? displayRetailPkr)
                                : c.soldPricePkr
                            }
                            required
                            onBlur={() => {
                              if (activeUnitMult > 1) {
                                setPackRateDrafts((prev) => {
                                  if (!(c.variantId in prev)) return prev;
                                  const next = { ...prev };
                                  delete next[c.variantId];
                                  return next;
                                });
                              }
                            }}
                            onKeyDown={(e) => {
                              handleCellArrowNav(e, idx, 2);
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                setPackRateDrafts((prev) => {
                                  if (!(c.variantId in prev)) return prev;
                                  const next = { ...prev };
                                  delete next[c.variantId];
                                  return next;
                                });
                                barcodeInputRef.current?.focus();
                              }
                            }}
                            onChange={(val) => {
                              setClientRequestId(makeClientRequestId());
                              setExtPriceDrafts((prev) => {
                                if (!(c.variantId in prev)) return prev;
                                const next = { ...prev };
                                delete next[c.variantId];
                                return next;
                              });
                              if (activeUnitMult > 1) {
                                setPackRateDrafts((prev) => ({ ...prev, [c.variantId]: val }));
                                const parsedPackRate = tryParsePkrToPaisa(val);
                                if (parsedPackRate === null || parsedPackRate <= 0n) return;
                                const perUnitPaisa =
                                  (parsedPackRate + BigInt(activeUnitMult) / 2n) /
                                  BigInt(activeUnitMult);
                                setCart((prev) =>
                                  prev.map((item) =>
                                    item.variantId === c.variantId
                                      ? { ...item, soldPricePkr: paisaToEditablePkr(perUnitPaisa) }
                                      : item,
                                  ),
                                );
                              } else {
                                setCart((prev) =>
                                  prev.map((item) =>
                                    item.variantId === c.variantId ? { ...item, soldPricePkr: val } : item,
                                  ),
                                );
                              }
                            }}
                          />
                        ) : (
                          <strong style={{ color: '#1d4ed8' }}>
                            {activeUnitMult > 1 ? displayRetailPkr : c.unitPriceDisplay}
                          </strong>
                        )}
                      </td>
                      <td style={{ background: '#991b1b', textAlign: c.isReturn ? 'right' : undefined }}>
                        {c.isReturn ? (
                          <strong className="tabular-nums" style={{ color: '#ffffff', fontSize: 13.5 }}>
                            -{formatPaisaPlain(lineGross)}
                          </strong>
                        ) : (
                        <CurrencyInput
                          inputRef={(el) => {
                            cellInputRefs.current[`${idx}:3`] = el;
                          }}
                          label=""
                          compact
                          containerStyle={{ background: '#991b1b', borderColor: '#7f1d1d' }}
                          inputStyle={{ color: '#ffffff', fontWeight: 800, fontSize: 13.5 }}
                          value={extPriceDrafts[c.variantId] ?? paisaToEditablePkr(lineNet)}
                          required
                          onChange={(val) => {
                            setExtPriceDrafts((prev) => ({ ...prev, [c.variantId]: val }));
                            const parsedTarget = tryParsePkrToPaisa(val);
                            if (parsedTarget === null) return;
                            const baseGross = computeScaledAmountPaisa(
                              c.quantity,
                              c.unitPricePaisa,
                              c.qtyScale,
                            );
                            if (parsedTarget <= baseGross) {
                              const nextDisc = baseGross - parsedTarget;
                              setClientRequestId(makeClientRequestId());
                              setCart((prev) =>
                                prev.map((item) =>
                                  item.variantId === c.variantId
                                    ? {
                                        ...item,
                                        soldPricePkr: paisaToEditablePkr(item.unitPricePaisa),
                                        discountPkr: nextDisc > 0n ? paisaToEditablePkr(nextDisc) : '',
                                      }
                                    : item,
                                ),
                              );
                            } else if (allowPriceOverride && c.quantity > 0) {
                              const qtyBig = BigInt(c.quantity);
                              const scaleBig = BigInt(c.qtyScale);
                              const newUnitPrice =
                                (parsedTarget * scaleBig + qtyBig - 1n) / qtyBig;
                              const newGross = computeScaledAmountPaisa(
                                c.quantity,
                                newUnitPrice,
                                c.qtyScale,
                              );
                              const nextDisc = newGross > parsedTarget ? newGross - parsedTarget : 0n;
                              setClientRequestId(makeClientRequestId());
                              setCart((prev) =>
                                prev.map((item) =>
                                  item.variantId === c.variantId
                                    ? {
                                        ...item,
                                        soldPricePkr: paisaToEditablePkr(newUnitPrice),
                                        discountPkr: nextDisc > 0n ? paisaToEditablePkr(nextDisc) : '',
                                      }
                                    : item,
                                ),
                              );
                            }
                          }}
                          onBlur={() => {
                            setExtPriceDrafts((prev) => {
                              if (!(c.variantId in prev)) return prev;
                              const next = { ...prev };
                              delete next[c.variantId];
                              return next;
                            });
                          }}
                          onKeyDown={(e) => {
                            handleCellArrowNav(e, idx, 3);
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              setExtPriceDrafts((prev) => {
                                if (!(c.variantId in prev)) return prev;
                                const next = { ...prev };
                                delete next[c.variantId];
                                return next;
                              });
                              barcodeInputRef.current?.focus();
                            }
                          }}
                        />
                        )}
                      </td>
                      <td
                        className="tabular-nums"
                        style={{
                          textAlign: 'right',
                          whiteSpace: 'nowrap',
                          background: c.availableQty <= 0 ? '#fef2f2' : '#f0fdfa',
                          fontWeight: 700,
                          fontSize: 12.5,
                          color: c.availableQty <= 0 ? '#b91c1c' : '#0f766e',
                        }}
                      >
                        {formatQtyDisplay(c.availableQty, c.qtyScale, c.unitType)}
                      </td>
                      <td style={{ background: '#fff1f2' }}>
                        <CurrencyInput
                          inputRef={(el) => {
                            cellInputRefs.current[`${idx}:5`] = el;
                          }}
                          label=""
                          compact
                          value={c.discountPkr}
                          required={false}
                          onKeyDown={(e) => {
                            handleCellArrowNav(e, idx, 5);
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              barcodeInputRef.current?.focus();
                            }
                          }}
                          onChange={(val) => {
                            setClientRequestId(makeClientRequestId());
                            setExtPriceDrafts((prev) => {
                              if (!(c.variantId in prev)) return prev;
                              const next = { ...prev };
                              delete next[c.variantId];
                              return next;
                            });
                            setCart((prev) =>
                              prev.map((item) =>
                                item.variantId === c.variantId ? { ...item, discountPkr: val } : item,
                              ),
                            );
                          }}
                        />
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap', background: lineMargin !== null && lineMargin < 0n ? '#fef2f2' : '#f0fdf4' }} className="tabular-nums">
                        {lineMargin === null ? (
                          <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>—</span>
                        ) : (
                          <strong style={{ color: lineMargin >= 0n ? '#15803d' : '#b91c1c', fontSize: 13 }}>
                            {formatPaisaPlain(lineMargin)}
                          </strong>
                        )}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '4px 6px', color: '#b91c1c' }}
                          onClick={() => {
                            setClientRequestId(makeClientRequestId());
                            setCart((prev) => prev.filter((item) => item.variantId !== c.variantId));
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {Array.from({ length: blankFillerRows }).map((_, fIdx) => (
                  <tr key={`blank-${fIdx}`} className="pos-bill-blank-row">
                    <td>&nbsp;</td>
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
        </div>

        {/* Classic Sub-Table Strip: Subtotal / Margin on Left, Bill Discount on Right */}
        <div className="pos-reg-midbar">
          <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap', fontSize: 13.5, fontWeight: 700, color: '#1e293b' }}>
            <span>Subtotal: <strong className="tabular-nums">{formatPaisaToDisplay(totals.subtotal)}</strong></span>
            {totals.returnCreditTotal > 0n && (
              <span
                style={{
                  padding: '2px 10px',
                  borderRadius: 4,
                  background: '#fef2f2',
                  border: '1px solid #fca5a5',
                  color: '#b91c1c',
                  fontWeight: 800,
                }}
              >
                Return (-): <span className="tabular-nums">-{formatPaisaToDisplay(totals.returnCreditTotal)}</span>
              </span>
            )}
            <span
              style={{
                padding: '2px 10px',
                borderRadius: 4,
                background: totals.totalMargin >= 0n ? '#dcfce7' : '#fee2e2',
                border: `1px solid ${totals.totalMargin >= 0n ? '#86efac' : '#fca5a5'}`,
                color: totals.totalMargin >= 0n ? '#14532d' : '#991b1b',
                fontWeight: 800,
              }}
            >
              Total Margin{totals.hasUnknownCost ? ' *' : ''}: <span className="tabular-nums">{formatPaisaPlain(totals.totalMargin)}</span>
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: '#1e293b', whiteSpace: 'nowrap' }}>
              Bill Disc Rs.
            </span>
            <div style={{ width: 108 }}>
              <CurrencyInput
                label=""
                compact
                value={invoiceDiscountPkr}
                required={false}
                onChange={(val) => {
                  setClientRequestId(makeClientRequestId());
                  setInvoiceDiscountPkr(val);
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Classic Dark-Teal POS Footer Bar (Square Action Tiles Left + Stacked Total/Cash/Change Right) */}
      <div className="pos-reg-footer">
        <div className="pos-reg-footer-main">
          {/* Left: Square Classic POS Icon Tiles */}
          <div className="pos-reg-tiles">
            <button
              type="button"
              className="pos-reg-tile pos-reg-tile-primary"
              disabled={checkingOut || cart.length === 0}
              style={
                f8Holding
                  ? {
                      background: '#fde047',
                      color: '#7c2d12',
                      borderColor: '#ea580c',
                    }
                  : undefined
              }
              onMouseDown={() => startF8Hold()}
              onMouseUp={() => releaseF8Hold(true)}
              onMouseLeave={() => releaseF8Hold(false)}
              title="Tap F8: Print | Hold F8 (0.6s): Direct Exact-Cash Print (Zero Change)"
            >
              <Printer size={22} />
              <span>{checkingOut ? 'Saving...' : f8Holding ? 'Hold Print...' : 'Print (F8)'}</span>
            </button>

            <button
              type="button"
              className="pos-reg-tile"
              disabled={cart.length === 0 || parkingBill || checkingOut}
              onClick={() => void handleParkCurrentBill()}
              title="Hold / Park Current Bill (F4)"
            >
              <PauseCircle size={22} color="#b45309" />
              <span>Hold (F4)</span>
            </button>

            <button
              type="button"
              className="pos-reg-tile"
              onClick={() => {
                void loadHeldBills();
                setHeldModalOpen(true);
              }}
              title="Recall Held Bills"
            >
              <Clock size={22} color={heldBills.length > 0 ? '#1d4ed8' : '#334155'} />
              <span>Recall ({heldBills.length})</span>
            </button>

            {onOpenReturn && (
              <button
                type="button"
                className="pos-reg-tile"
                onClick={onOpenReturn}
                title="Return / Exchange Item"
              >
                <RotateCcw size={22} color="#9f1239" />
                <span>Return</span>
              </button>
            )}

            <button
              type="button"
              className="pos-reg-tile"
              onClick={() => {
                setQaError(null);
                setQuickAddOpen(true);
              }}
              title="Quick Add New Item (F2)"
            >
              <PackagePlus size={22} color="#3730a3" />
              <span>New (F2)</span>
            </button>

            <button
              type="button"
              className="pos-reg-tile"
              disabled={cart.length === 0}
              onClick={() => {
                setCart([]);
                setInvoiceDiscountPkr('');
                setAmountReceivedPkr('');
                setClientRequestId(makeClientRequestId());
              }}
              title="Clear Current Bill"
            >
              <Trash2 size={22} color="#b91c1c" />
              <span>Clear</span>
            </button>
          </div>

          {/* Right: Classic Stacked Total Rs. / Cash Paid Rs. / Change Rs. Readout Boxes */}
          <div className="pos-reg-totals">
            <div className="pos-reg-total-row">
              <span className="pos-reg-total-label">Total Rs.</span>
              <div className="pos-reg-readout pos-reg-readout-total tabular-nums">
                {formatPaisaPlain(totals.grandTotal)}
              </div>
            </div>

            <div className="pos-reg-total-row">
              <span className="pos-reg-total-label">
                {isCreditSale ? 'Cash Paid Rs.' : 'Cash Paid Rs.'}
              </span>
              <input
                ref={cashReceivedInputRef}
                type="text"
                inputMode="decimal"
                className="pos-reg-cash-input tabular-nums"
                placeholder="0.00"
                value={amountReceivedPkr}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^\d.]/g, '');
                  setClientRequestId(makeClientRequestId());
                  setAmountReceivedPkr(cleaned);
                  if (cashEnterArmed) {
                    setCashEnterArmed(false);
                    if (cashEnterTimerRef.current) clearTimeout(cashEnterTimerRef.current);
                  }
                }}
                onBlur={() => {
                  if (cashEnterArmed) {
                    setCashEnterArmed(false);
                    if (cashEnterTimerRef.current) clearTimeout(cashEnterTimerRef.current);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && cart.length > 0 && !checkingOut) {
                    e.preventDefault();
                    if (cashEnterArmed) {
                      setCashEnterArmed(false);
                      if (cashEnterTimerRef.current) clearTimeout(cashEnterTimerRef.current);
                      void handleCheckout(true);
                    } else {
                      setCashEnterArmed(true);
                      if (cashEnterTimerRef.current) clearTimeout(cashEnterTimerRef.current);
                      cashEnterTimerRef.current = setTimeout(() => {
                        setCashEnterArmed(false);
                      }, 4000);
                    }
                  } else if (e.key === 'Escape') {
                    setCashEnterArmed(false);
                    if (cashEnterTimerRef.current) clearTimeout(cashEnterTimerRef.current);
                    barcodeInputRef.current?.focus();
                  }
                }}
              />
            </div>

            <div className="pos-reg-total-row">
              <span className="pos-reg-total-label">
                {totals.creditDue > 0n ? 'Udhaar Due Rs.' : 'Change Rs.'}
              </span>
              <div
                className="pos-reg-readout tabular-nums"
                style={{
                  color: totals.creditDue > 0n ? '#b91c1c' : '#0f172a',
                  background: totals.creditDue > 0n ? '#fee2e2' : '#ffffff',
                }}
              >
                {totals.creditDue > 0n
                  ? formatPaisaPlain(totals.creditDue)
                  : totals.change !== null
                    ? formatPaisaPlain(totals.change)
                    : '0'}
              </div>
            </div>

            {cashEnterArmed && (
              <div style={{ textAlign: 'right', fontSize: 12, fontWeight: 800, color: '#bbf7d0' }}>
                Press Enter again to Print Bill (2/2)
              </div>
            )}
          </div>
        </div>

        {/* Bottom-most Classic Function Key Strip */}
        <div className="pos-reg-keys">
          <span>F2: New Item</span>
          <span>F3: Qty</span>
          <span>F4: Hold Bill</span>
          <span>F8: Print Bill</span>
          <span>F9: Scan / Search</span>
          <span>F12: Cash Paid (2× Enter = Print)</span>
        </div>
      </div>

      {/* Weight / Amount-to-Weight Quick-Entry Modal */}
      <Modal
        open={Boolean(weightTarget)}
        title={weightTarget ? `${weightTarget.designName} — Enter Weight or Rupees` : 'Enter Weight'}
        onClose={() => setWeightTarget(null)}
        maxWidth={460}
      >
        {weightTarget && (
          <form onSubmit={handleConfirmWeightEntry} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {weightError && <div className="alert alert-error">{weightError}</div>}

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                padding: '8px 12px',
                borderRadius: 8,
                background: '#f0fdf4',
                border: '1px solid #bbf7d0',
                fontSize: 13,
              }}
            >
              <span>
                Rate: <strong>{weightTarget.unitPriceDisplay} / {weightTarget.unitLabel}</strong>
              </span>
              <span>
                In Stock: <strong>{formatQtyDisplay(weightTarget.availableQty, weightTarget.qtyScale, weightTarget.unitType)}</strong>
              </span>
            </div>

            {/* Preset Weight Chips */}
            <div>
              <label className="field-label">Quick Presets</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {(weightTarget.unitType === 'LITER'
                  ? [
                      { label: '250 ml (0.25 L)', val: '0.25' },
                      { label: '500 ml (0.5 L)', val: '0.5' },
                      { label: '1 Liter', val: '1' },
                      { label: '2 Liter', val: '2' },
                    ]
                  : [
                      { label: '250 g (0.25 kg)', val: '0.25' },
                      { label: '500 g (0.5 kg)', val: '0.5' },
                      { label: '1 kg', val: '1' },
                      { label: '2 kg', val: '2' },
                      { label: '5 kg', val: '5' },
                    ]
                ).map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    className={`btn ${amountInputPkr === '' && weightInput === preset.val ? 'btn-primary' : ''}`}
                    style={{ padding: '5px 10px', fontSize: 12 }}
                    onClick={() => {
                      setWeightInput(preset.val);
                      setAmountInputPkr('');
                      setWeightError(null);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid-2">
              <div>
                <label className="field-label">By Weight ({weightTarget.unitLabel})</label>
                <input
                  type="text"
                  className="input"
                  value={weightInput}
                  onChange={(e) => {
                    setWeightInput(e.target.value);
                    setAmountInputPkr('');
                    setWeightError(null);
                  }}
                  placeholder="e.g. 0.5 or 1.25"
                />
              </div>

              <div>
                <label className="field-label">OR By Rupees (Rs.)</label>
                <input
                  ref={amountInputRef}
                  type="text"
                  className="input"
                  value={amountInputPkr}
                  onChange={(e) => {
                    setAmountInputPkr(e.target.value);
                    setWeightError(null);
                  }}
                  placeholder="e.g. 200 (auto kg)"
                />
              </div>
            </div>

            {/* Live Exact Preview */}
            {(() => {
              let previewQty: number | null = null;
              let previewTotal: bigint | null = null;
              if (amountInputPkr.trim() !== '') {
                const targetP = tryParsePkrToPaisa(amountInputPkr);
                if (targetP && targetP > 0n) {
                  const calc = computeAmountToWeightBase(targetP, weightTarget.unitPricePaisa, weightTarget.qtyScale);
                  if (calc) {
                    previewQty = calc.qtyBase;
                    previewTotal = calc.actualLineTotalPaisa;
                  }
                }
              } else {
                const q = tryParseQtyInputToBase(weightInput, weightTarget.qtyScale);
                if (q) {
                  previewQty = q;
                  previewTotal = computeScaledAmountPaisa(q, weightTarget.unitPricePaisa, weightTarget.qtyScale);
                }
              }
              return previewQty && previewTotal !== null ? (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: '#14532d',
                    color: '#ffffff',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontWeight: 700,
                  }}
                >
                  <span>{formatQtyDisplay(previewQty, weightTarget.qtyScale, weightTarget.unitType)}</span>
                  <span style={{ color: '#ffd86b', fontSize: 16 }}>
                    {formatPaisaToDisplay(previewTotal)}
                  </span>
                </div>
              ) : null;
            })()}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setWeightTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                <Scale size={14} />
                {weightTarget.replaceExisting ? 'Update Cart Qty' : 'Add to Cart'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Held / Parked Bills Modal */}
      <Modal
        open={heldModalOpen}
        title={`Held / Parked Bills (${heldBills.length})`}
        onClose={() => setHeldModalOpen(false)}
        maxWidth={560}
      >
        {heldBills.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
            No parked bills right now. Press <strong>Park Bill (F4)</strong> while items are in cart to pause a customer&apos;s bill.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {heldBills.map((h) => (
              <div
                key={h.id}
                style={{
                  border: '1px solid var(--border-strong)',
                  borderRadius: 8,
                  padding: 12,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                    {h.holdNo} · {h.customerName || 'Walk-in Customer'}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {h.itemCount} item(s) · <strong>{h.subtotalDisplay}</strong> · Parked{' '}
                    {new Date(h.createdAt).toLocaleTimeString('en-US', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '5px 10px', fontSize: 12 }}
                    onClick={() => void handleResumeHeldBill(h)}
                  >
                    <PlayCircle size={13} />
                    Resume
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '5px 8px', fontSize: 12, color: '#b91c1c' }}
                    onClick={() => void handleDiscardHeldBill(h.id)}
                    title="Discard held bill"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Quick Add New Item (F2) Modal — right from POS Counter! */}
      <Modal
        open={quickAddOpen}
        title="Quick Add New Item (F2) — Seedha Bill Mein Add Hoga"
        onClose={() => setQuickAddOpen(false)}
        maxWidth={500}
      >
        <form onSubmit={(e) => void handleQuickAddSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {qaError && <div className="alert alert-error" style={{ marginBottom: 0 }}>{qaError}</div>}

          <div style={{ display: 'grid', gridTemplateColumns: '0.75fr 1.65fr', gap: 10 }}>
            <div>
              <label className="field-label">Item # (Optional)</label>
              <input
                type="text"
                className="input mono"
                value={qaItemCode}
                onChange={(e) => setQaItemCode(e.target.value)}
                placeholder="Auto (e.g. 267)"
              />
            </div>
            <div>
              <label className="field-label">Product Name *</label>
              <input
                type="text"
                className="input"
                autoFocus
                required
                value={qaName}
                onChange={(e) => setQaName(e.target.value)}
                placeholder="e.g. Lux Soap / Pepsi 1.5L"
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 0.85fr', gap: 10, alignItems: 'end' }}>
            <CurrencyInput
              label="Khareed Cost"
              value={qaCostPkr}
              onChange={setQaCostPkr}
              required={false}
              placeholder="e.g. 120"
            />
            <CurrencyInput
              label="Retail Price *"
              value={qaPricePkr}
              onChange={setQaPricePkr}
              required
              placeholder="e.g. 150"
            />
            <div>
              <label className="field-label">Stock Qty *</label>
              <input
                type="number"
                min={1}
                className="input"
                required
                value={qaStock}
                onChange={(e) => setQaStock(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="field-label">Scan Company Barcode (Optional)</label>
            <input
              type="text"
              className="input mono"
              value={qaBarcode}
              onChange={(e) => setQaBarcode(e.target.value)}
              placeholder="Scan barcode here or leave blank..."
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn" onClick={() => setQuickAddOpen(false)} disabled={qaSaving}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={qaSaving}>
              <PackagePlus size={15} />
              {qaSaving ? 'Saving...' : 'Save & Add to Bill'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Small Popup: Item / Barcode Not Found on POS Counter */}
      <Modal
        open={Boolean(notFoundQuery)}
        title="Item Mojood Nahi Hai"
        onClose={dismissNotFoundAndFocusSearch}
        maxWidth={400}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 8,
              background: '#fef2f2',
              border: '1px solid #fecaca',
              color: '#991b1b',
              fontSize: 13.5,
              lineHeight: 1.5,
            }}
          >
            <div>
              <strong className="mono" style={{ fontSize: 14 }}>
                &ldquo;{notFoundQuery}&rdquo;
              </strong>{' '}
              system mein mojood nahi hai.
            </div>
            <div style={{ marginTop: 6, color: '#7f1d1d', fontWeight: 700, fontSize: 13 }}>
              Agar naya item add karna ho to <strong>F2</strong> dabayein.
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="btn"
              onClick={openQuickAddFromNotFound}
              style={{ fontWeight: 700 }}
            >
              <PackagePlus size={14} />
              Add Item (F2)
            </button>
            <button
              ref={notFoundOkRef}
              type="button"
              className="btn btn-primary"
              autoFocus
              onClick={dismissNotFoundAndFocusSearch}
              style={{ minWidth: 92, fontWeight: 800 }}
            >
              OK (Enter)
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
