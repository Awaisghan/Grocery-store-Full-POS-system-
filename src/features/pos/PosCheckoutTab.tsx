import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  RotateCcw,
  Scale,
  ScanBarcode,
  Search,
  ShoppingBag,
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
  const qtyInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const cashEnterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [costDrafts, setCostDrafts] = useState<Record<string, string>>({});
  const [availQtyDrafts, setAvailQtyDrafts] = useState<Record<string, string>>({});
  const [adjustingVariantId, setAdjustingVariantId] = useState<string | null>(null);
  const [extPriceDrafts, setExtPriceDrafts] = useState<Record<string, string>>({});
  const [cashEnterArmed, setCashEnterArmed] = useState(false);

  const [heldBills, setHeldBills] = useState<HeldSaleRecord[]>([]);
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [parkingBill, setParkingBill] = useState(false);
  const [holdMessage, setHoldMessage] = useState<string | null>(null);
  const [nowMs] = useState(() => Date.now());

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
        stockFilter: 'in_stock',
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
        stockFilter: 'in_stock',
      });
      if (res.ok) {
        setSearchResults(res.data.items);
      }
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    window.poshak?.inventory
      .list({ limit: 50, stockFilter: 'in_stock' })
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
      },
      customQtyBase?: number,
      replaceExisting = false,
    ) => {
      setError(null);
      setLastSale(null);
      setPrintMessage(null);
      setHoldMessage(null);

      const unitType: GroceryUnitType = entry.unitType ?? 'PCS';
      const allowDecimalQty = Boolean(entry.allowDecimalQty);
      const qtyScale: 1 | 1000 = allowDecimalQty ? 1000 : 1;
      const unitLabel = entry.unitLabel ?? (unitType === 'KG' ? 'kg' : unitType === 'LITER' ? 'liter' : unitType === 'GRAM' ? 'g' : 'pcs');
      const addQty =
        customQtyBase ??
        (qtyScale === 1000 ? Math.min(1000, entry.availableQty) : 1);

      if (entry.availableQty <= 0) {
        setError(`"${entry.designName}" is currently out of stock.`);
        return;
      }

      setCart((prev) => {
        const existing = prev.find((c) => c.variantId === entry.variantId);
        if (existing) {
          const nextQty = replaceExisting ? addQty : existing.quantity + addQty;
          if (nextQty > entry.availableQty) {
            setError(
              `Only ${formatQtyDisplay(entry.availableQty, qtyScale, unitType)} of "${entry.designName}" available in stock.`,
            );
            return prev;
          }
          return prev.map((c) =>
            c.variantId === entry.variantId
              ? { ...c, quantity: nextQty, availableQty: entry.availableQty }
              : c,
          );
        }
        if (addQty > entry.availableQty) {
          setError(
            `Only ${formatQtyDisplay(entry.availableQty, qtyScale, unitType)} of "${entry.designName}" available in stock.`,
          );
          return prev;
        }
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
            soldPricePkr: paisaToEditablePkr(entry.unitPricePaisa),
            quantity: addQty,
            discountPkr: '',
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
        const msg =
          res.data.status === 'UNKNOWN_BARCODE'
            ? `Unknown barcode "${code}". Cannot add to cart.`
            : res.data.status === 'BARCODE_DEACTIVATED'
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
      };
      const lookupData = res.data as typeof res.data & {
        unitCostPaisa?: string | null;
        unitCostDisplay?: string;
        nearestExpiryAt?: string | null;
      };
      addVariantToCart({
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
      });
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

  const handleUnifiedBarSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = search.trim();
    if (!raw || !window.poshak) return;

    // 1. Try exact barcode lookup first (fast for USB scanner or typed barcode)
    const bcRes = await window.poshak.sales.lookupBarcode({ code: raw });
    if (bcRes.ok && bcRes.data.status === 'FOUND_ACTIVE' && bcRes.data.variant) {
      const v = bcRes.data.variant as typeof bcRes.data.variant & {
        unitType?: GroceryUnitType;
        unitLabel?: string;
        allowDecimalQty?: boolean;
        qtyScale?: 1 | 1000;
      };
      const bcData = bcRes.data as typeof bcRes.data & {
        unitCostPaisa?: string | null;
        unitCostDisplay?: string;
        nearestExpiryAt?: string | null;
      };
      addVariantToCart({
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
      });
      setSearch('');
      setSearchResults([]);
      barcodeInputRef.current?.focus();
      return;
    }

    // 2. If user typed a product name and there is a clear match in search results, add top match
    if (searchResults.length === 1) {
      const item = searchResults[0];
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
      });
      setSearch('');
      setSearchResults([]);
      barcodeInputRef.current?.focus();
      return;
    }

    // 3. Otherwise trigger fresh search dropdown
    await loadCatalog(raw);
  };

  // Safe global USB HID scanner listener (automatically ignores inputs/modals)
  useBarcodeScanner({
    enabled: !checkingOut,
    onScan: (code) => {
      void handleBarcodeScan(code);
    },
  });

  const totals = useMemo(() => {
    let subtotal = 0n;
    let itemDiscounts = 0n;
    let totalKnownCost = 0n;
    let hasUnknownCost = false;
    for (const c of cart) {
      const effectivePrice = allowPriceOverride
        ? (tryParsePkrToPaisa(c.soldPricePkr) ?? c.unitPricePaisa)
        : c.unitPricePaisa;
      const gross = computeScaledAmountPaisa(c.quantity, effectivePrice, c.qtyScale);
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
    const grandTotal = subtotal > invDisc ? subtotal - invDisc : 0n;
    const totalMargin = grandTotal - totalKnownCost;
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

  const handleCheckout = async (andPrint: boolean) => {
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

    const cashInputRaw = isCreditSale && amountReceivedPkr.trim() === '' ? '0' : amountReceivedPkr;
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

    setCheckingOut(true);
    try {
      const res = await window.poshak.sales.create({
        clientRequestId,
        customerId: selectedCustomerId || null,
        isCreditSale: Boolean(selectedCustomerId && isCreditSale),
        advanceAppliedPkr: selectedCustomerId ? (advCheck.normalizedForIpc ?? undefined) : undefined,
        overrideCreditLimit: overrideCreditLimit || undefined,
        creditLimitOverrideReason: overrideCreditLimit ? creditLimitOverrideReason.trim() : undefined,
        invoiceDiscountPkr: invDiscCheck.normalizedForIpc ?? undefined,
        amountReceivedPkr: cashCheck.normalizedForIpc!,
        notes: notes.trim() || null,
        items: cart.map((c) => {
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

  const handleCommitAvailQty = async (item: CartItem) => {
    const raw = availQtyDrafts[item.variantId];
    if (raw === undefined) return;

    const clearDraft = () =>
      setAvailQtyDrafts((prev) => {
        if (!(item.variantId in prev)) return prev;
        const next = { ...prev };
        delete next[item.variantId];
        return next;
      });

    const trimmed = raw.trim();
    if (!trimmed) {
      clearDraft();
      return;
    }

    const targetQtyBase = item.allowDecimalQty
      ? tryParseQtyInputToBase(trimmed, item.qtyScale)
      : /^\d+$/.test(trimmed)
        ? parseInt(trimmed, 10)
        : null;

    if (targetQtyBase === null || targetQtyBase < 0) {
      setError(`Enter a valid available stock quantity for "${item.designName}".`);
      clearDraft();
      return;
    }

    if (targetQtyBase < item.quantity) {
      setError(
        `Available stock cannot be less than bill quantity (${formatQtyDisplay(item.quantity, item.qtyScale, item.unitType)}).`,
      );
      clearDraft();
      return;
    }

    const delta = targetQtyBase - item.availableQty;
    if (delta === 0) {
      clearDraft();
      return;
    }

    if (!window.poshak?.inventory) {
      clearDraft();
      return;
    }

    setAdjustingVariantId(item.variantId);
    setError(null);
    try {
      const res = await window.poshak.inventory.adjust({
        variantId: item.variantId,
        direction: delta > 0 ? 'IN' : 'OUT',
        quantity: Math.abs(delta),
        costUnknown: delta > 0 && item.unitCostPaisa === null,
        costPerUnitPkr:
          delta > 0 && item.unitCostPaisa !== null
            ? paisaToEditablePkr(item.unitCostPaisa)
            : undefined,
        reason: 'Quick stock update from POS Counter',
      });
      if (!res.ok) {
        setError(res.error.message);
        clearDraft();
        return;
      }
      setCart((prev) =>
        prev.map((c) =>
          c.variantId === item.variantId ? { ...c, availableQty: targetQtyBase } : c,
        ),
      );
      setHoldMessage(
        `Updated available stock for "${item.designName}" to ${formatQtyDisplay(targetQtyBase, item.qtyScale, item.unitType)}.`,
      );
      clearDraft();
    } finally {
      setAdjustingVariantId(null);
    }
  };

  // Auto-scroll bill table to newest scanned item
  useEffect(() => {
    if (billScrollRef.current && cart.length > 0) {
      billScrollRef.current.scrollTop = billScrollRef.current.scrollHeight;
    }
  }, [cart.length]);

  // Cleanup cash double-Enter timer on unmount
  useEffect(() => {
    return () => {
      if (cashEnterTimerRef.current) clearTimeout(cashEnterTimerRef.current);
    };
  }, []);

  // Keyboard shortcuts: F3 Manual Qty, F4 Park Bill, F8 Confirm & Print, F9 Barcode Focus, F12 Cash Received
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F3' && cart.length > 0 && !checkingOut && !weightTarget) {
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
        void handleCheckout(true);
      } else if (e.key === 'F9') {
        e.preventDefault();
        barcodeInputRef.current?.focus();
      } else if (e.key === 'F12') {
        e.preventDefault();
        cashReceivedInputRef.current?.focus();
        cashReceivedInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, selectedVariantId, allowPriceOverride, checkingOut, weightTarget, handleParkCurrentBill]);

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

    if (finalQtyBase > weightTarget.availableQty) {
      setWeightError(
        `Only ${formatQtyDisplay(weightTarget.availableQty, weightTarget.qtyScale, weightTarget.unitType)} available in stock.`,
      );
      return;
    }

    addVariantToCart(weightTarget, finalQtyBase, Boolean(weightTarget.replaceExisting));
    setWeightTarget(null);
  };

  return (
    <div className="pos-counter-viewport">
      {/* Top Bar: Unified Scan / Search + Hold/Park Actions (Pinned at top — never scrolls away!) */}
      <div className="pos-panel" style={{ flexShrink: 0 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <form
              onSubmit={(e) => void handleUnifiedBarSubmit(e)}
              style={{ position: 'relative', flex: '1 1 360px', display: 'flex', gap: 8 }}
            >
              <div style={{ position: 'relative', flex: 1 }}>
                <Search
                  size={16}
                  style={{
                    position: 'absolute',
                    left: 12,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: '#14532d',
                    pointerEvents: 'none',
                  }}
                />
                <input
                  ref={barcodeInputRef}
                  autoFocus
                  className="input"
                  style={{
                    paddingLeft: 36,
                    paddingTop: 10,
                    paddingBottom: 10,
                    fontSize: 14.5,
                    fontWeight: 600,
                    borderColor: '#14532d',
                  }}
                  placeholder="Scan barcode OR search product by name / brand (F9)..."
                  value={search}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearch(val);
                    if (!val.trim()) setSearchResults([]);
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
                      border: '1.5px solid #14532d',
                      borderRadius: 10,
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
                      searchResults.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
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
                            });
                            setSearch('');
                            setSearchResults([]);
                            barcodeInputRef.current?.focus();
                          }}
                          style={{
                            width: '100%',
                            border: 'none',
                            borderBottom: '1px solid #e2e8f0',
                            background: '#ffffff',
                            padding: '10px 14px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            cursor: 'pointer',
                            textAlign: 'left',
                            fontFamily: 'inherit',
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 13.5, color: '#0f172a' }}>
                              {item.designName}
                              {item.brand ? ` (${item.brand})` : ''}
                            </div>
                            <div style={{ fontSize: 11.5, color: '#64748b' }}>
                              Unit: <strong>{item.unitLabel ?? 'pcs'}</strong> · Stock:{' '}
                              <strong>{item.availableQtyDisplay ?? `${item.availableQty} pcs`}</strong>
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <strong style={{ color: '#14532d', fontSize: 14 }}>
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

              <button type="submit" className="btn btn-primary" disabled={!search.trim()}>
                <ScanBarcode size={16} />
                Add
              </button>
            </form>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                style={{
                  padding: '9px 12px',
                  fontSize: 12.5,
                  background: '#fffbeb',
                  borderColor: '#f59e0b',
                  color: '#92400e',
                  fontWeight: 700,
                }}
                disabled={cart.length === 0 || parkingBill || checkingOut}
                onClick={() => void handleParkCurrentBill()}
                title="Park current bill (F4) and serve next customer"
              >
                <PauseCircle size={15} />
                Park Bill (F4)
              </button>
              <button
                type="button"
                className="btn"
                style={{
                  padding: '9px 12px',
                  fontSize: 12.5,
                  background: heldBills.length > 0 ? '#eff6ff' : '#ffffff',
                  borderColor: heldBills.length > 0 ? '#2563eb' : 'var(--border-strong)',
                  color: heldBills.length > 0 ? '#1d4ed8' : 'var(--text-primary)',
                  fontWeight: 700,
                }}
                onClick={() => {
                  void loadHeldBills();
                  setHeldModalOpen(true);
                }}
              >
                <Clock size={15} />
                Held Bills ({heldBills.length})
              </button>
              {onOpenReturn && (
                <button
                  type="button"
                  className="btn"
                  style={{
                    padding: '9px 12px',
                    fontSize: 12.5,
                    background: '#fef2f2',
                    borderColor: '#f87171',
                    color: '#991b1b',
                    fontWeight: 700,
                  }}
                  onClick={onOpenReturn}
                  title="Return or exchange an item from a previous bill"
                >
                  <RotateCcw size={15} />
                  Return Item
                </button>
              )}
            </div>
          </div>

          {/* Optional Compact Quick-Tap Strip ONLY for loose items flagged as Quick-Tap */}
          {quickTapItems.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: '#14532d', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Zap size={12} /> Loose Quick-Tap:
              </span>
              {quickTapItems.map((qt) => (
                <button
                  key={qt.id}
                  type="button"
                  className="btn"
                  style={{
                    padding: '4px 9px',
                    fontSize: 12,
                    background: '#f0fdf4',
                    borderColor: '#86efac',
                    color: '#14532d',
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
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 0, padding: '6px 10px', fontSize: 12.5, flexShrink: 0 }}>{error}</div>}
      {holdMessage && <div className="alert alert-success" style={{ marginBottom: 0, padding: '6px 10px', fontSize: 12.5, flexShrink: 0 }}>{holdMessage}</div>}
      {lastSale && (
        <div className="alert alert-success" style={{ marginBottom: 0, padding: '6px 10px', fontSize: 12.5, flexShrink: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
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

      {/* Main Split Workspace: Left = Full-Height Bill Table, Right = Clean Cashier Payment Panel */}
      <div className="pos-main-split">
        <div className="pos-panel pos-bill-panel">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 6,
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700, fontSize: 13.5, color: '#14532d' }}>
              Current Bill ({cart.length} {cart.length === 1 ? 'item' : 'items'})
            </span>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              <strong>F3</strong> Qty · <strong>F12</strong> Cash (2× Enter = Print) · <strong>F8</strong> Print · <strong>F9</strong> Scan
            </span>
          </div>
          {cart.length > 0 && (
            <button
              type="button"
              className="btn"
              style={{ padding: '3px 8px', fontSize: 11.5, color: '#b91c1c' }}
              onClick={() => {
                setCart([]);
                setClientRequestId(makeClientRequestId());
              }}
            >
              <Trash2 size={12} /> Clear Bill
            </button>
          )}
        </div>

        {cart.length === 0 ? (
          <div
            style={{
              flex: 1,
              minHeight: 140,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              border: '1.5px dashed #cbd5e1',
              borderRadius: 8,
              background: '#f8fafc',
              color: '#64748b',
            }}
          >
            <ScanBarcode size={30} color="#15803d" strokeWidth={1.6} />
            <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>
              Counter Ready — Bill Khali Hai
            </div>
            <div style={{ fontSize: 12 }}>
              USB scanner se barcode scan karein ya upar product ka naam search karein.
            </div>
          </div>
        ) : (
          <div ref={billScrollRef} className="pos-bill-scroll">
            <table className="pos-bill-table">
              <thead>
                <tr>
                  <th style={{ textAlign: 'center', width: 38 }}>#</th>
                  <th style={{ textAlign: 'right', width: 76 }}>Cost</th>
                  <th style={{ width: 82 }}>Item #</th>
                  <th>Item Name</th>
                  <th style={{ width: 120, textAlign: 'center' }}>Qty</th>
                  <th style={{ width: 78, textAlign: 'right' }}>Price</th>
                  <th style={{ textAlign: 'right', width: 98 }}>Ext Price</th>
                  <th style={{ textAlign: 'right', width: 82 }}>Avail Qty</th>
                  <th style={{ width: 72, textAlign: 'right' }}>Disc</th>
                  <th style={{ textAlign: 'right', width: 82 }}>Margin</th>
                  <th style={{ textAlign: 'center', width: 38 }}>Del</th>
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
                  const expiryWarning =
                    c.nearestExpiryAt &&
                    new Date(c.nearestExpiryAt).getTime() <= nowMs + 30 * 24 * 60 * 60 * 1000;
                  const isExpired =
                    c.nearestExpiryAt && new Date(c.nearestExpiryAt).getTime() < nowMs;

                  const isSelectedRow =
                    selectedVariantId === c.variantId ||
                    (!selectedVariantId && idx === cart.length - 1);

                  return (
                    <tr
                      key={c.variantId}
                      onClick={() => setSelectedVariantId(c.variantId)}
                      className={isSelectedRow ? 'pos-bill-row-active' : undefined}
                    >
                      <td className="tabular-nums" style={{ textAlign: 'center', whiteSpace: 'nowrap', fontWeight: 700, color: '#14532d', fontSize: 12 }}>
                        {idx + 1})
                      </td>
                      <td>
                        <CurrencyInput
                          label=""
                          compact
                          placeholder="0"
                          value={
                            costDrafts[c.variantId] ??
                            (c.unitCostPaisa !== null ? paisaToEditablePkr(c.unitCostPaisa) : '')
                          }
                          required={false}
                          onChange={(val) => {
                            setCostDrafts((prev) => ({ ...prev, [c.variantId]: val }));
                            const trimmed = val.trim();
                            if (trimmed === '') {
                              setCart((prev) =>
                                prev.map((item) =>
                                  item.variantId === c.variantId
                                    ? { ...item, unitCostPaisa: null, unitCostDisplay: 'Unknown' }
                                    : item,
                                ),
                              );
                              return;
                            }
                            const parsedCost = tryParsePkrToPaisa(trimmed);
                            if (parsedCost === null) return;
                            setCart((prev) =>
                              prev.map((item) =>
                                item.variantId === c.variantId
                                  ? {
                                      ...item,
                                      unitCostPaisa: parsedCost,
                                      unitCostDisplay: formatPaisaToDisplay(parsedCost),
                                    }
                                  : item,
                              ),
                            );
                          }}
                          onBlur={() => {
                            setCostDrafts((prev) => {
                              if (!(c.variantId in prev)) return prev;
                              const next = { ...prev };
                              delete next[c.variantId];
                              return next;
                            });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              setCostDrafts((prev) => {
                                if (!(c.variantId in prev)) return prev;
                                const next = { ...prev };
                                delete next[c.variantId];
                                return next;
                              });
                              barcodeInputRef.current?.focus();
                            }
                          }}
                        />
                      </td>
                      <td className="mono tabular-nums" style={{ fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap', color: '#334155' }}>
                        {c.designCode}
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>
                            {c.designName}
                          </span>
                          {expiryWarning && (
                            <Badge variant={isExpired ? 'danger' : 'warning'}>
                              <AlertTriangle size={10} />
                              {isExpired ? 'Expired' : 'Expiring'}
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {c.allowDecimalQty ? (
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: '4px 8px', fontSize: 12 }}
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
                            {formatQtyDisplay(c.quantity, 1000, c.unitType)}
                          </button>
                        ) : (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '3px 6px' }}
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
                                        ? { ...item, quantity: item.quantity - 1 }
                                        : item,
                                    )
                                    .filter((item) => item.quantity > 0),
                                );
                              }}
                            >
                              <Minus size={12} />
                            </button>
                            <input
                              ref={(el) => {
                                qtyInputRefs.current[c.variantId] = el;
                              }}
                              type="text"
                              inputMode="numeric"
                              aria-label={`Quantity for ${c.designName}`}
                              value={qtyDrafts[c.variantId] ?? String(c.quantity)}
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
                                if (parsed > c.availableQty) {
                                  setError(
                                    `Only ${formatQtyDisplay(c.availableQty, c.qtyScale, c.unitType)} of "${c.designName}" available in stock.`,
                                  );
                                  setClientRequestId(makeClientRequestId());
                                  setCart((prev) =>
                                    prev.map((item) =>
                                      item.variantId === c.variantId
                                        ? { ...item, quantity: c.availableQty }
                                        : item,
                                    ),
                                  );
                                  setQtyDrafts((prev) => ({
                                    ...prev,
                                    [c.variantId]: String(c.availableQty),
                                  }));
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
                                width: 42,
                                textAlign: 'center',
                                fontWeight: 700,
                                fontSize: 13,
                                padding: '3px 4px',
                                border: '1px solid var(--border-strong)',
                                borderRadius: 5,
                                background: '#ffffff',
                                fontFamily: 'inherit',
                              }}
                            />
                            <button
                              type="button"
                              className="btn"
                              style={{ padding: '3px 6px' }}
                              disabled={c.quantity >= c.availableQty}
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
                                      ? { ...item, quantity: Math.min(item.availableQty, item.quantity + 1) }
                                      : item,
                                  ),
                                );
                              }}
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                        )}
                      </td>
                      <td>
                        {allowPriceOverride ? (
                          <CurrencyInput
                            label=""
                            compact
                            value={c.soldPricePkr}
                            required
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
                                  item.variantId === c.variantId ? { ...item, soldPricePkr: val } : item,
                                ),
                              );
                            }}
                          />
                        ) : (
                          <strong>{c.unitPriceDisplay}</strong>
                        )}
                      </td>
                      <td>
                        <CurrencyInput
                          label=""
                          compact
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
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <input
                            type="text"
                            inputMode={c.allowDecimalQty ? 'decimal' : 'numeric'}
                            aria-label={`Available stock for ${c.designName}`}
                            disabled={adjustingVariantId === c.variantId}
                            value={
                              availQtyDrafts[c.variantId] ??
                              (c.allowDecimalQty
                                ? formatQtyNumber(c.availableQty, c.qtyScale)
                                : String(c.availableQty))
                            }
                            onFocus={(e) => {
                              setSelectedVariantId(c.variantId);
                              e.currentTarget.select();
                            }}
                            onChange={(e) => {
                              const cleaned = c.allowDecimalQty
                                ? e.target.value.replace(/[^\d.]/g, '')
                                : e.target.value.replace(/[^\d]/g, '');
                              setAvailQtyDrafts((prev) => ({ ...prev, [c.variantId]: cleaned }));
                            }}
                            onBlur={() => void handleCommitAvailQty(c)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleCommitAvailQty(c).then(() => {
                                  barcodeInputRef.current?.focus();
                                });
                              } else if (e.key === 'Escape') {
                                setAvailQtyDrafts((prev) => {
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
                              width: 52,
                              textAlign: 'right',
                              fontWeight: 700,
                              fontSize: 12,
                              padding: '3px 5px',
                              border: '1px solid var(--border-strong)',
                              borderRadius: 5,
                              background: c.availableQty <= 0 ? '#fef2f2' : '#f8fafc',
                              color: c.availableQty <= 0 ? '#b91c1c' : '#0f172a',
                              fontFamily: 'inherit',
                            }}
                          />
                          <span style={{ fontSize: 10.5, color: '#64748b' }}>{c.unitLabel}</span>
                        </div>
                      </td>
                      <td>
                        <CurrencyInput
                          label=""
                          compact
                          value={c.discountPkr}
                          required={false}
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
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className="tabular-nums">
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
              </tbody>
            </table>
          </div>
        )}

          {/* Bill Table Summary Strip (always visible right under the items!) */}
          <div
            style={{
              marginTop: 8,
              padding: '7px 12px',
              borderRadius: 8,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 12,
              fontSize: 13,
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', color: '#334155' }}>
              <span>Items: <strong>{cart.length}</strong></span>
              <span>Subtotal: <strong className="tabular-nums">{formatPaisaToDisplay(totals.subtotal)}</strong></span>
              {totals.invDisc > 0n && (
                <span>Bill Disc: <strong className="tabular-nums" style={{ color: '#b91c1c' }}>−{formatPaisaPlain(totals.invDisc)}</strong></span>
              )}
            </div>
            <div
              style={{
                padding: '3px 10px',
                borderRadius: 999,
                background: totals.totalMargin >= 0n ? '#dcfce7' : '#fee2e2',
                border: `1px solid ${totals.totalMargin >= 0n ? '#86efac' : '#fca5a5'}`,
                color: totals.totalMargin >= 0n ? '#14532d' : '#991b1b',
                fontWeight: 700,
                fontSize: 13,
              }}
            >
              Total Margin{totals.hasUnknownCost ? ' *' : ''}:{' '}
              <span className="tabular-nums">{formatPaisaPlain(totals.totalMargin)}</span>
            </div>
          </div>
        </div>

        {/* Right: Spacious, Crystal-Clear Cashier Payment Panel */}
        <div className="pos-panel pos-pay-panel">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* 1. Big Unmistakable Payable Total */}
            <div
              style={{
                background: 'linear-gradient(135deg, #14532d 0%, #15803d 100%)',
                color: '#ffffff',
                borderRadius: 10,
                padding: '12px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              }}
            >
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#bbf7d0' }}>
                Payable Total
              </span>
              <span className="tabular-nums" style={{ fontSize: 26, fontWeight: 800, lineHeight: 1.15 }}>
                {formatPaisaToDisplay(totals.grandTotal)}
              </span>
            </div>

            {/* 2. Cash Received [F12] + Quick Cash */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <CurrencyInput
                inputRef={cashReceivedInputRef}
                label={isCreditSale ? 'Cash Paid Now (PKR) [F12]' : 'Cash Received (PKR) * [F12]'}
                value={amountReceivedPkr}
                required={!isCreditSale}
                onChange={(val) => {
                  setClientRequestId(makeClientRequestId());
                  setAmountReceivedPkr(val);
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
              {cashEnterArmed && (
                <div
                  style={{
                    padding: '4px 8px',
                    borderRadius: 6,
                    background: '#dcfce7',
                    border: '1px solid #86efac',
                    color: '#14532d',
                    fontSize: 12,
                    fontWeight: 700,
                    textAlign: 'center',
                  }}
                >
                  Press Enter again to Print Bill (2/2)
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4 }}>
                <button
                  type="button"
                  className="pos-quick-cash-chip pos-quick-cash-exact"
                  style={{ padding: '4px 2px', fontSize: 11.5 }}
                  disabled={cart.length === 0}
                  onClick={() => {
                    const netCashDue =
                      totals.grandTotal > totals.advApplied
                        ? totals.grandTotal - totals.advApplied
                        : 0n;
                    const whole = netCashDue / 100n;
                    const frac = netCashDue % 100n;
                    const exactStr =
                      frac === 0n
                        ? whole.toString()
                        : `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
                    setClientRequestId(makeClientRequestId());
                    setAmountReceivedPkr(exactStr);
                  }}
                >
                  Exact
                </button>
                {['500', '1000', '2000', '5000'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="pos-quick-cash-chip"
                    style={{ padding: '4px 2px', fontSize: 11.5 }}
                    disabled={cart.length === 0}
                    onClick={() => {
                      setClientRequestId(makeClientRequestId());
                      setAmountReceivedPkr(preset);
                    }}
                  >
                    {Number(preset) >= 1000 ? `${Number(preset) / 1000}k` : preset}
                  </button>
                ))}
              </div>
            </div>

            {/* 3. Live Change / Udhaar Banner */}
            {totals.creditDue > 0n ? (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: 8,
                  background: '#fef2f2',
                  border: '1.5px solid #fca5a5',
                  color: '#991b1b',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 700 }}>Udhaar Due</span>
                <strong className="tabular-nums" style={{ fontSize: 17 }}>
                  {formatPaisaToDisplay(totals.creditDue)}
                </strong>
              </div>
            ) : (
              totals.change !== null && (
                <div
                  style={{
                    padding: '8px 12px',
                    borderRadius: 8,
                    background: '#eff6ff',
                    border: '1.5px solid #93c5fd',
                    color: '#1e40af',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 700 }}>Change to Return</span>
                  <strong className="tabular-nums" style={{ fontSize: 17 }}>
                    {formatPaisaToDisplay(totals.change)}
                  </strong>
                </div>
              )
            )}

            {/* 4. Bill Discount & Note */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <label style={{ fontSize: 11.5, fontWeight: 600, color: '#475569', display: 'block', marginBottom: 3 }}>
                  Bill Discount
                </label>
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
              <div>
                <label style={{ fontSize: 11.5, fontWeight: 600, color: '#475569', display: 'block', marginBottom: 3 }}>
                  Bill Note
                </label>
                <input
                  className="input"
                  style={{ padding: '4px 7px', fontSize: 12 }}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional..."
                />
              </div>
            </div>

            {/* 5. Customer / Udhaar Account */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ fontSize: 11.5, fontWeight: 700, color: '#14532d' }}>
                Customer / Udhaar (Optional)
              </label>
              <select
                className="input"
                style={{ padding: '6px 8px', fontSize: 12.5 }}
                value={selectedCustomerId}
                onChange={(e) => {
                  setClientRequestId(makeClientRequestId());
                  setSelectedCustomerId(e.target.value);
                }}
              >
                <option value="">Walk-in Customer (Cash Sale)</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.customerCode} · {c.name} {c.phone ? `(${c.phone})` : ''}
                  </option>
                ))}
              </select>

              {selectedCustomerDetail && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11.5, background: '#f8fafc', padding: '7px 9px', borderRadius: 6, border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', color: 'var(--text-secondary)' }}>
                    <span>Due: <strong>{selectedCustomerDetail.totalInvoiceDueDisplay}</strong></span>
                    <span>Adv: <strong>{selectedCustomerDetail.paymentAdvanceAvailableDisplay}</strong></span>
                  </div>

                  <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={isCreditSale}
                      onChange={(e) => {
                        setClientRequestId(makeClientRequestId());
                        setIsCreditSale(e.target.checked);
                      }}
                    />
                    Allow Credit / Udhaar Sale
                  </label>

                  {BigInt(selectedCustomerDetail.paymentAdvanceAvailablePaisa) > 0n && (
                    <CurrencyInput
                      label="Apply Advance (PKR)"
                      compact
                      value={advanceAppliedPkr}
                      required={false}
                      onChange={(val) => {
                        setClientRequestId(makeClientRequestId());
                        setAdvanceAppliedPkr(val);
                      }}
                    />
                  )}

                  {selectedCustomerDetail.creditLimitPaisa !== null &&
                    totals.creditDue > 0n &&
                    BigInt(selectedCustomerDetail.totalInvoiceDuePaisa) + totals.creditDue >
                      BigInt(selectedCustomerDetail.creditLimitPaisa) && (
                      <div className="alert alert-error" style={{ padding: '5px 7px', marginBottom: 0, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11 }}>
                        <span>Credit limit ({selectedCustomerDetail.creditLimitDisplay}) exceeded.</span>
                        <label style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                          <input
                            type="checkbox"
                            checked={overrideCreditLimit}
                            onChange={(e) => setOverrideCreditLimit(e.target.checked)}
                          />
                          Owner Override
                        </label>
                        {overrideCreditLimit && (
                          <input
                            className="input"
                            style={{ padding: '4px 6px', fontSize: 11 }}
                            placeholder="Override reason..."
                            value={creditLimitOverrideReason}
                            onChange={(e) => setCreditLimitOverrideReason(e.target.value)}
                          />
                        )}
                      </div>
                    )}
                </div>
              )}
            </div>
          </div>

          {/* 6. Big Clear Action Buttons Pinned at Bottom of Right Panel */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 8, borderTop: '1px solid #e2e8f0' }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', padding: '11px 14px', fontSize: 14.5, fontWeight: 800, justifyContent: 'center' }}
              disabled={checkingOut || cart.length === 0}
              onClick={() => void handleCheckout(true)}
            >
              <Printer size={17} />
              {checkingOut ? 'Processing...' : 'Confirm & Print (F8)'}
            </button>
            <button
              type="button"
              className="btn"
              style={{ width: '100%', padding: '8px 12px', fontSize: 13, fontWeight: 700, justifyContent: 'center' }}
              disabled={checkingOut || cart.length === 0}
              onClick={() => void handleCheckout(false)}
            >
              <ShoppingBag size={15} />
              {checkingOut ? 'Processing...' : 'Confirm Sale (No Print)'}
            </button>
          </div>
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
    </div>
  );
}
