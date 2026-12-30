import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Minus,
  PackagePlus,
  Plus,
  ScanBarcode,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { CurrencyInput } from '../../components/ui/CurrencyInput';
import { Modal } from '../../components/ui/Modal';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import {
  formatPaisaPlain,
  formatPaisaToDisplay,
  tryParsePkrToPaisa,
  validatePkrInput,
} from '../../utils/currencyInput';
import {
  computeScaledAmountPaisa,
  tryParseQtyInputToBase,
} from '../../utils/quantityInput';
import type {
  GroceryProductItem,
  GroceryUnitType,
  PurchaseLineInput,
  SupplierItem,
} from '../../types/ipc';

interface SmartPurchaseLine {
  key: string;
  productId: string;
  code: string;
  name: string;
  unitType: GroceryUnitType;
  unitLabel: string;
  allowDecimalQty: boolean;
  qtyScale: 1 | 1000;
  availableQtyDisplay: string;
  packSizeBase: number | null;
  packSizeDisplay: string | null;
  packUnitLabel: string | null;
  mode: 'UNIT' | 'PACK';
  qtyInput: string;
  costPkr: string; // per unit in UNIT mode, per pack in PACK mode
  salePricePkr: string; // editable retail price per unit
  originalSalePricePkr: string;
  discountPkr: string;
}

function paisaToEditablePkr(paisaStr: string | null | undefined): string {
  if (!paisaStr) return '';
  const paisa = BigInt(paisaStr);
  const whole = paisa / 100n;
  const frac = paisa % 100n;
  return frac === 0n
    ? whole.toString()
    : `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}

interface SmartPurchaseTabProps {
  onPurchaseSaved?: () => void;
}

export function SmartPurchaseTab({ onPurchaseSaved }: SmartPurchaseTabProps) {
  const [suppliers, setSuppliers] = useState<SupplierItem[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [invoiceDiscountPkr, setInvoiceDiscountPkr] = useState('');
  const [cashPaidPkr, setCashPaidPkr] = useState('');

  // Search / Scan state
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<GroceryProductItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  // Purchase sheet rows
  const [lines, setLines] = useState<SmartPurchaseLine[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Quick Add Supplier modal
  const [quickSupOpen, setQuickSupOpen] = useState(false);
  const [newSupName, setNewSupName] = useState('');
  const [newSupPhone, setNewSupPhone] = useState('');
  const [creatingSup, setCreatingSup] = useState(false);
  const [quickSupError, setQuickSupError] = useState<string | null>(null);

  // Quick Add New Product modal (directly from Purchase Counter — F2!)
  const [defaultCategoryId, setDefaultCategoryId] = useState('');
  const [quickProdOpen, setQuickProdOpen] = useState(false);
  const [qpItemCode, setQpItemCode] = useState('');
  const [qpName, setQpName] = useState('');
  const [qpUnitType, setQpUnitType] = useState<GroceryUnitType>('PCS');
  const [qpPackSize, setQpPackSize] = useState('');
  const [qpPackLabel, setQpPackLabel] = useState('Box');
  const [qpCostPkr, setQpCostPkr] = useState('');
  const [qpSalePkr, setQpSalePkr] = useState('');
  const [qpBarcode, setQpBarcode] = useState('');
  const [creatingProd, setCreatingProd] = useState(false);
  const [quickProdError, setQuickProdError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const cashPaidInputRef = useRef<HTMLInputElement | null>(null);
  const searchItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const cellInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const focusTableCell = useCallback((rowIdx: number, colIdx: number): boolean => {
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
        if (rowIdx + 1 < lines.length) {
          setSelectedKey(lines[rowIdx + 1].key);
          focusTableCell(rowIdx + 1, colIdx);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (rowIdx > 0) {
          setSelectedKey(lines[rowIdx - 1].key);
          focusTableCell(rowIdx - 1, colIdx);
        } else {
          searchInputRef.current?.focus();
        }
      } else if (e.key === 'ArrowRight') {
        const input = e.currentTarget;
        const atEnd =
          input.selectionStart === null ||
          (input.selectionStart === input.value.length &&
            input.selectionEnd === input.value.length) ||
          (input.selectionStart === 0 && input.selectionEnd === input.value.length);
        if (atEnd && colIdx < 3) {
          e.preventDefault();
          focusTableCell(rowIdx, colIdx + 1);
        }
      } else if (e.key === 'ArrowLeft') {
        const input = e.currentTarget;
        const atStart =
          input.selectionStart === null ||
          (input.selectionStart === 0 && input.selectionEnd === 0) ||
          (input.selectionStart === 0 && input.selectionEnd === input.value.length);
        if (atStart && colIdx > 0) {
          e.preventDefault();
          focusTableCell(rowIdx, colIdx - 1);
        }
      }
    },
    [lines, focusTableCell],
  );

  useEffect(() => {
    let cancelled = false;
    window.poshak?.suppliers
      .list({ limit: 100, includeInactive: false })
      .then((res) => {
        if (cancelled || !res.ok) return;
        setSuppliers(res.data.items);
        setSupplierId((prev) => prev || res.data.items[0]?.id || '');
      });
    window.poshak?.catalog
      .listCategories({ includeInactive: false })
      .then((res) => {
        if (!cancelled && res.ok && res.data.length > 0) {
          setDefaultCategoryId(res.data[0].id);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const addProductToSheet = useCallback((p: GroceryProductItem) => {
    setError(null);
    setSuccessMsg(null);

    const hasPack = Boolean(p.packSizeBase && p.packSizeBase > 1);
    const defaultMode: 'UNIT' | 'PACK' = hasPack && !p.allowDecimalQty ? 'PACK' : 'UNIT';
    const unitCostBig = p.unitCostPaisa ? BigInt(p.unitCostPaisa) : null;
    const defaultCostPkr =
      unitCostBig !== null
        ? defaultMode === 'PACK' && p.packSizeBase
          ? paisaToEditablePkr(
              computeScaledAmountPaisa(p.packSizeBase, unitCostBig, p.qtyScale).toString(),
            )
          : paisaToEditablePkr(p.unitCostPaisa)
        : '';
    const retailPkr = paisaToEditablePkr(p.sellingPricePaisa);

    setLines((prev) => {
      const existing = prev.find((l) => l.productId === p.id);
      if (existing) {
        const curQty = parseFloat(existing.qtyInput) || 0;
        const nextQty = existing.allowDecimalQty && existing.mode === 'UNIT'
          ? String(Number((curQty + 1).toFixed(3)))
          : String(Math.floor(curQty) + 1);
        setSelectedKey(existing.key);
        return prev.map((l) => (l.key === existing.key ? { ...l, qtyInput: nextQty } : l));
      }
      const newKey = `pl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setSelectedKey(newKey);
      return [
        ...prev,
        {
          key: newKey,
          productId: p.id,
          code: p.code,
          name: p.name,
          unitType: p.unitType,
          unitLabel: p.unitLabel,
          allowDecimalQty: p.allowDecimalQty,
          qtyScale: p.qtyScale,
          availableQtyDisplay: p.availableQtyDisplay ?? `${p.availableQty ?? 0} ${p.unitLabel}`,
          packSizeBase: p.packSizeBase ?? null,
          packSizeDisplay: p.packSizeDisplay ?? null,
          packUnitLabel: p.packUnitLabel ?? null,
          mode: defaultMode,
          qtyInput: '1',
          costPkr: defaultCostPkr,
          salePricePkr: retailPkr,
          originalSalePricePkr: retailPkr,
          discountPkr: '',
        },
      ];
    });

    setSearch('');
    setSearchResults([]);
    setHighlightedIdx(0);
    searchInputRef.current?.focus();
  }, []);

  // Debounced product search
  useEffect(() => {
    const trimmed = search.trim();
    if (!trimmed || !window.poshak?.groceryProducts) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearching(true);
      window.poshak?.groceryProducts
        .list({ limit: 20, search: trimmed, includeInactive: false })
        .then((res) => {
          if (cancelled) return;
          setSearching(false);
          if (res.ok) {
            setSearchResults(res.data.items);
            setHighlightedIdx(0);
          }
        });
    }, 140);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search]);

  // Auto-scroll highlighted search dropdown item
  useEffect(() => {
    if (searchResults.length > 0 && highlightedIdx >= 0) {
      searchItemRefs.current[highlightedIdx]?.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      });
    }
  }, [highlightedIdx, searchResults.length]);

  // Auto-scroll purchase table to newest row
  useEffect(() => {
    if (tableScrollRef.current && lines.length > 0) {
      tableScrollRef.current.scrollTop = tableScrollRef.current.scrollHeight;
    }
  }, [lines.length]);

  const handleScanOrSearchCode = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim();
      if (!code || !window.poshak?.groceryProducts) return;
      setError(null);
      const res = await window.poshak.groceryProducts.list({
        limit: 15,
        search: code,
        includeInactive: false,
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      if (res.data.items.length === 0) {
        setError(`No product found for "${code}". Add it in Products & Stock first.`);
        return;
      }
      const exactMatch =
        res.data.items.find((p) =>
          p.barcodes.some((b) => b.code.toLowerCase() === code.toLowerCase()),
        ) ??
        res.data.items.find((p) => p.code.toLowerCase() === code.toLowerCase()) ??
        (res.data.items.length === 1 ? res.data.items[0] : null);

      if (exactMatch) {
        addProductToSheet(exactMatch);
      } else {
        setSearchResults(res.data.items);
        setHighlightedIdx(0);
      }
    },
    [addProductToSheet],
  );

  // Global USB Barcode Scanner listener
  useBarcodeScanner({
    enabled: !saving && !quickSupOpen && !quickProdOpen,
    onScan: (code) => {
      void handleScanOrSearchCode(code);
    },
  });

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = search.trim();
    if (!raw) return;

    if (searchResults.length > 0 && highlightedIdx >= 0 && highlightedIdx < searchResults.length) {
      const exactBc = searchResults.find((p) =>
        p.barcodes.some((b) => b.code.toLowerCase() === raw.toLowerCase()),
      );
      const exactCode = searchResults.find((p) => p.code.toLowerCase() === raw.toLowerCase());
      addProductToSheet(exactBc ?? exactCode ?? searchResults[highlightedIdx]);
      return;
    }
    await handleScanOrSearchCode(raw);
  };

  // Compute live line totals & grand totals using exact BigInt paisa math
  const computed = useMemo(() => {
    let subtotal = 0n;
    const lineTotals = new Map<string, bigint>();

    for (const line of lines) {
      const costPaisa = tryParsePkrToPaisa(line.costPkr) ?? 0n;
      const discPaisa = tryParsePkrToPaisa(line.discountPkr) ?? 0n;
      const gross =
        line.mode === 'PACK'
          ? BigInt(Math.max(0, parseInt(line.qtyInput, 10) || 0)) * costPaisa
          : computeScaledAmountPaisa(
              Math.max(
                0,
                line.allowDecimalQty
                  ? (tryParseQtyInputToBase(line.qtyInput, line.qtyScale) ?? 0)
                  : parseInt(line.qtyInput, 10) || 0,
              ),
              costPaisa,
              line.qtyScale,
            );
      const net = gross > discPaisa ? gross - discPaisa : 0n;
      lineTotals.set(line.key, net);
      subtotal += net;
    }

    const invDisc = tryParsePkrToPaisa(invoiceDiscountPkr) ?? 0n;
    const grandTotal = subtotal > invDisc ? subtotal - invDisc : 0n;
    const cashPaid = tryParsePkrToPaisa(cashPaidPkr) ?? 0n;
    const duePaisa = grandTotal > cashPaid ? grandTotal - cashPaid : 0n;

    return { subtotal, invDisc, grandTotal, cashPaid, duePaisa, lineTotals };
  }, [lines, invoiceDiscountPkr, cashPaidPkr]);

  const handleSaveAndConfirm = useCallback(async () => {
    if (!window.poshak?.purchases || saving) return;
    setError(null);
    setSuccessMsg(null);

    if (!supplierId) {
      setError('Please select a Supplier first (or click + Supplier to add one).');
      return;
    }
    if (lines.length === 0) {
      setError('Scan or search at least one product to purchase.');
      return;
    }

    const invDiscCheck = validatePkrInput(invoiceDiscountPkr, { required: false });
    if (!invDiscCheck.valid) {
      setError(`Bill Discount: ${invDiscCheck.error}`);
      return;
    }

    const cashPaidCheck = validatePkrInput(cashPaidPkr, { required: false });
    if (!cashPaidCheck.valid) {
      setError(`Cash Paid: ${cashPaidCheck.error}`);
      return;
    }

    const payloadItems: PurchaseLineInput[] = [];
    const priceUpdates: Array<{ productId: string; sellingPricePkr: string }> = [];

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const costCheck = validatePkrInput(line.costPkr, { required: true });
      if (!costCheck.valid) {
        setError(`Row ${i + 1} (${line.name}) Cost Rate: ${costCheck.error}`);
        return;
      }
      const discCheck = validatePkrInput(line.discountPkr, { required: false });
      if (!discCheck.valid) {
        setError(`Row ${i + 1} (${line.name}) Discount: ${discCheck.error}`);
        return;
      }

      if (line.mode === 'PACK' && line.packSizeBase && line.packSizeBase > 1) {
        const packCount = parseInt(line.qtyInput, 10);
        if (!Number.isInteger(packCount) || packCount <= 0) {
          setError(`Row ${i + 1} (${line.name}): Enter a valid number of ${line.packUnitLabel || 'Boxes'}.`);
          return;
        }
        payloadItems.push({
          variantId: line.productId,
          purchaseMode: 'PACK',
          packCount,
          packSizeBase: line.packSizeBase,
          packUnitLabel: line.packUnitLabel || 'Box',
          packCostPkr: costCheck.normalizedForIpc!,
          discountPkr: discCheck.normalizedForIpc ?? undefined,
        });
      } else {
        const qtyBase = line.allowDecimalQty
          ? tryParseQtyInputToBase(line.qtyInput, line.qtyScale)
          : /^\d+$/.test(line.qtyInput.trim())
            ? parseInt(line.qtyInput.trim(), 10)
            : null;
        if (!qtyBase || qtyBase <= 0) {
          setError(`Row ${i + 1} (${line.name}): Enter a valid quantity.`);
          return;
        }
        payloadItems.push({
          variantId: line.productId,
          quantity: qtyBase,
          unitCostPkr: costCheck.normalizedForIpc!,
          discountPkr: discCheck.normalizedForIpc ?? undefined,
        });
      }

      if (
        line.salePricePkr.trim() !== '' &&
        line.salePricePkr.trim() !== line.originalSalePricePkr.trim()
      ) {
        const sellCheck = validatePkrInput(line.salePricePkr, { required: true });
        if (sellCheck.valid && sellCheck.normalizedForIpc) {
          priceUpdates.push({
            productId: line.productId,
            sellingPricePkr: sellCheck.normalizedForIpc,
          });
        }
      }
    }

    setSaving(true);
    try {
      // 1. Create Draft
      const draftRes = await window.poshak.purchases.createDraft({
        supplierId,
        supplierInvoiceNo: supplierInvoiceNo.trim() || null,
        invoiceDate: new Date(`${invoiceDate}T00:00:00.000Z`).toISOString(),
        invoiceDiscountPkr: invDiscCheck.normalizedForIpc ?? undefined,
        notes: null,
        items: payloadItems,
      });
      if (!draftRes.ok) {
        setError(draftRes.error.message);
        return;
      }

      // 2. Immediately Confirm -> adds all FIFO stock batches & updates Supplier Payable Ledger
      const confirmRes = await window.poshak.purchases.confirm({ id: draftRes.data.id });
      if (!confirmRes.ok) {
        setError(`Draft created, but confirmation failed: ${confirmRes.error.message}`);
        return;
      }
      const confirmed = confirmRes.data;

      // 3. Update any Retail Sale Prices the user adjusted on this sheet
      if (priceUpdates.length > 0 && window.poshak.groceryProducts) {
        for (const pu of priceUpdates) {
          await window.poshak.groceryProducts.update({
            id: pu.productId,
            sellingPricePkr: pu.sellingPricePkr,
          });
        }
      }

      // 4. If Cash Paid > 0, record Supplier Payment directly against this confirmed invoice (auto-syncs Cash Drawer!)
      let paySummary = 'Recorded on Supplier Udhaar / Payable.';
      const paidPaisa = tryParsePkrToPaisa(cashPaidPkr) ?? 0n;
      if (paidPaisa > 0n && window.poshak.suppliers) {
        const allocPaisa =
          paidPaisa > BigInt(confirmed.grandTotalPaisa)
            ? BigInt(confirmed.grandTotalPaisa)
            : paidPaisa;
        const payRes = await window.poshak.suppliers.recordPayment({
          clientRequestId: `pur-pay-${confirmed.id}-${Date.now()}`,
          supplierId,
          type: 'INVOICE_PAYMENT',
          method: 'CASH',
          amountPkr: cashPaidCheck.normalizedForIpc!,
          allocationMode: 'MANUAL',
          allocations: [
            {
              purchaseInvoiceId: confirmed.id,
              amountPkr: paisaToEditablePkr(allocPaisa.toString()),
            },
          ],
          notes: `Paid on Purchase ${confirmed.invoiceNo ?? confirmed.id}`,
        });
        if (payRes.ok) {
          paySummary = `Cash paid: ${formatPaisaToDisplay(paidPaisa)}.`;
        } else {
          paySummary = `Stock added, but cash payment failed: ${payRes.error.message}`;
        }
      }

      setLines([]);
      setSupplierInvoiceNo('');
      setInvoiceDiscountPkr('');
      setCashPaidPkr('');
      setSelectedKey(null);
      setSuccessMsg(
        `Purchase ${confirmed.invoiceNo ?? ''} Confirmed! Stock added (${confirmed.grandTotalDisplay}). ${paySummary}`,
      );
      onPurchaseSaved?.();
      searchInputRef.current?.focus();
    } finally {
      setSaving(false);
    }
  }, [
    saving,
    supplierId,
    lines,
    invoiceDiscountPkr,
    cashPaidPkr,
    supplierInvoiceNo,
    invoiceDate,
    onPurchaseSaved,
  ]);

  // Keyboard shortcuts: F2 Quick New Product, F8 Save & Stock, F9 Search focus, F12 Cash Paid, plus global ↑↓←→ grid nav
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (quickSupOpen || quickProdOpen) return;
      if (e.key === 'F2' && !saving) {
        e.preventDefault();
        setQuickProdError(null);
        setQuickProdOpen(true);
      } else if (e.key === 'F8' && lines.length > 0 && !saving) {
        e.preventDefault();
        void handleSaveAndConfirm();
      } else if (e.key === 'F9') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F12') {
        e.preventDefault();
        cashPaidInputRef.current?.focus();
        cashPaidInputRef.current?.select();
      } else if (
        lines.length > 0 &&
        (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      ) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        e.preventDefault();
        const curIdx = Math.max(0, lines.findIndex((l) => l.key === selectedKey));
        if (e.key === 'ArrowDown') {
          const nextIdx = Math.min(lines.length - 1, curIdx + 1);
          setSelectedKey(lines[nextIdx].key);
          focusTableCell(nextIdx, 0);
        } else if (e.key === 'ArrowUp') {
          const nextIdx = Math.max(0, curIdx - 1);
          setSelectedKey(lines[nextIdx].key);
          focusTableCell(nextIdx, 0);
        } else if (e.key === 'ArrowRight') {
          setSelectedKey(lines[curIdx].key);
          focusTableCell(curIdx, 0);
        } else if (e.key === 'ArrowLeft') {
          setSelectedKey(lines[curIdx].key);
          focusTableCell(curIdx, 3);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickSupOpen, quickProdOpen, lines, selectedKey, saving, handleSaveAndConfirm, focusTableCell]);

  const handleQuickCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak?.groceryProducts || !defaultCategoryId) return;
    if (!qpName.trim() || !qpSalePkr.trim()) {
      setQuickProdError('Product Name and Sale Rate are required.');
      return;
    }
    setCreatingProd(true);
    setQuickProdError(null);
    try {
      const res = await window.poshak.groceryProducts.create({
        itemCode: qpItemCode.trim() || null,
        name: qpName.trim(),
        categoryId: defaultCategoryId,
        unitType: qpUnitType,
        sellingPricePkr: qpSalePkr.trim(),
        packSizeInput: qpPackSize.trim() || null,
        packUnitLabel: qpPackSize.trim() ? qpPackLabel : null,
        barcodes: qpBarcode.trim() ? [{ code: qpBarcode.trim(), label: null }] : [],
        initialStockInput: null, // Purchase invoice itself adds the FIFO stock!
        initialCostPkr: null,
      });
      if (!res.ok) {
        setQuickProdError(res.error.message);
        return;
      }
      const created = res.data;
      const enteredCostPaisa = qpCostPkr.trim() ? tryParsePkrToPaisa(qpCostPkr.trim()) : null;
      addProductToSheet({
        ...created,
        unitCostPaisa: enteredCostPaisa !== null ? enteredCostPaisa.toString() : null,
      });
      setQuickProdOpen(false);
      setQpItemCode('');
      setQpName('');
      setQpUnitType('PCS');
      setQpPackSize('');
      setQpPackLabel('Box');
      setQpCostPkr('');
      setQpSalePkr('');
      setQpBarcode('');
      setSuccessMsg(`Created "${created.name}" & added to Purchase Sheet! Enter Qty & press Save & Stock (F8).`);
    } finally {
      setCreatingProd(false);
    }
  };

  const handleQuickCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak?.suppliers || !newSupName.trim()) return;
    setCreatingSup(true);
    setQuickSupError(null);
    try {
      const res = await window.poshak.suppliers.create({
        name: newSupName.trim(),
        phone: newSupPhone.trim() || null,
      });
      if (!res.ok) {
        setQuickSupError(res.error.message);
        return;
      }
      setSuppliers((prev) => [res.data, ...prev]);
      setSupplierId(res.data.id);
      setNewSupName('');
      setNewSupPhone('');
      setQuickSupOpen(false);
      searchInputRef.current?.focus();
    } finally {
      setCreatingSup(false);
    }
  };

  const [tableViewportHeight, setTableViewportHeight] = useState(360);

  useEffect(() => {
    const el = tableScrollRef.current;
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
    Math.floor((tableViewportHeight - 34 - lines.length * 46) / 29),
  );

  return (
    <div className="pos-counter-viewport pos-register-shell">
      {/* Top Classic Register Bar: Scan/Search Product + Supplier + Bill # + Date */}
      <div className="pos-reg-top">
        <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
          <form
            onSubmit={(e) => void handleSearchSubmit(e)}
            style={{ position: 'relative', flex: '2 1 320px', display: 'flex', gap: 6, alignItems: 'end' }}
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
                  ref={searchInputRef}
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
                  placeholder="Scan barcode, type Item #, or product name..."
                  value={search}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSearch(val);
                    setHighlightedIdx(0);
                    if (!val.trim()) setSearchResults([]);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      if (searchResults.length > 0) {
                        e.preventDefault();
                        setHighlightedIdx((prev) => (prev + 1 < searchResults.length ? prev + 1 : 0));
                      } else if (!search.trim() && lines.length > 0) {
                        e.preventDefault();
                        setSelectedKey(lines[0].key);
                        focusTableCell(0, 0);
                      }
                    } else if (e.key === 'ArrowUp' && searchResults.length > 0) {
                      e.preventDefault();
                      setHighlightedIdx((prev) => (prev - 1 >= 0 ? prev - 1 : searchResults.length - 1));
                    } else if (e.key === 'Escape') {
                      setSearch('');
                      setSearchResults([]);
                    }
                  }}
                />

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
                      <div style={{ padding: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                          No product found for &ldquo;{search.trim()}&rdquo;.
                        </span>
                        <button
                          type="button"
                          className="btn btn-primary"
                          style={{ padding: '5px 10px', fontSize: 12 }}
                          onClick={() => {
                            const raw = search.trim();
                            if (/^\d{6,}$/.test(raw)) {
                              setQpBarcode(raw);
                              setQpName('');
                            } else {
                              setQpName(raw);
                              setQpBarcode('');
                            }
                            setQuickProdError(null);
                            setQuickProdOpen(true);
                          }}
                        >
                          <PackagePlus size={14} /> + Create New Product (F2)
                        </button>
                      </div>
                    ) : (
                      searchResults.map((p, sIdx) => (
                        <button
                          key={p.id}
                          ref={(el) => {
                            searchItemRefs.current[sIdx] = el;
                          }}
                          type="button"
                          onMouseEnter={() => setHighlightedIdx(sIdx)}
                          onClick={() => addProductToSheet(p)}
                          style={{
                            width: '100%',
                            border: 'none',
                            borderBottom: '1px solid #e2e8f0',
                            background: sIdx === highlightedIdx ? '#dcfce7' : '#ffffff',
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
                              <span className="mono" style={{ fontSize: 11, padding: '1px 6px', borderRadius: 4, background: '#e0f2fe', color: '#0369a1', fontWeight: 700 }}>
                                {p.code}
                              </span>
                              <span>{p.name}</span>
                            </div>
                            <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                              Last Cost: <strong style={{ color: '#b45309' }}>{p.unitCostDisplay ?? '—'}</strong> · Stock:{' '}
                              <strong style={{ color: '#0f766e' }}>{p.availableQtyDisplay ?? `${p.availableQty ?? 0} ${p.unitLabel}`}</strong>
                              {p.packSizeDisplay && p.packUnitLabel && (
                                <span> · 1 {p.packUnitLabel} = {p.packSizeDisplay} {p.unitLabel}</span>
                              )}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <strong style={{ color: '#1d4ed8', fontSize: 13.5 }}>
                              Sale: {p.sellingPricePkr}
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
              style={{ padding: '7px 13px', background: '#0f5c5c', borderColor: '#0f5c5c' }}
              disabled={!search.trim()}
            >
              <ScanBarcode size={15} />
              Add
            </button>
          </form>

          {/* Supplier Select + Quick Add Supplier */}
          <div style={{ flex: '1.2 1 220px', display: 'flex', gap: 5, alignItems: 'end' }}>
            <div style={{ flex: 1 }}>
              <label className="pos-reg-label">Supplier (Khareedari) *</label>
              <select
                className="input"
                style={{ padding: '7px 9px', fontSize: 13, fontWeight: 700, background: '#ffffff' }}
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
              >
                <option value="">Select Supplier...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.phone ? `(${s.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="btn"
              style={{ padding: '7px 10px', background: '#ffffff', fontWeight: 700, color: '#0f5c5c', borderColor: '#0f5c5c' }}
              onClick={() => {
                setQuickSupError(null);
                setQuickSupOpen(true);
              }}
              title="Quickly add a new Supplier"
            >
              <UserPlus size={15} />
            </button>
          </div>

          <div style={{ width: 120 }}>
            <label className="pos-reg-label">Supplier Bill #</label>
            <input
              type="text"
              className="input"
              style={{ padding: '7px 8px', fontSize: 13, background: '#ffffff' }}
              value={supplierInvoiceNo}
              onChange={(e) => setSupplierInvoiceNo(e.target.value)}
              placeholder="Optional"
            />
          </div>

          <div style={{ width: 138 }}>
            <label className="pos-reg-label">Date</label>
            <input
              type="date"
              className="input"
              style={{ padding: '6px 8px', fontSize: 12.5, fontWeight: 700, background: '#ffffff' }}
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
          </div>
        </div>
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: 0, padding: '5px 10px', fontSize: 12.5, flexShrink: 0, borderRadius: 0 }}>{error}</div>}
      {successMsg && <div className="alert alert-success" style={{ marginBottom: 0, padding: '5px 10px', fontSize: 12.5, flexShrink: 0, borderRadius: 0 }}>{successMsg}</div>}

      {/* Middle: Full-Page Purchase Register Sheet */}
      <div className="pos-bill-full">
        <div ref={tableScrollRef} className="pos-bill-scroll">
          <table className="pos-bill-table">
            <thead>
              <tr>
                <th style={{ textAlign: 'center', width: 34 }}>#</th>
                <th style={{ width: 76 }}>Item No</th>
                <th>Item Name</th>
                <th style={{ width: 174, textAlign: 'center' }}>Qty / Unit</th>
                <th style={{ width: 96, textAlign: 'right', background: '#92400e' }}>Cost Rate</th>
                <th style={{ width: 92, textAlign: 'right', background: '#1e40af' }}>Sale Rate</th>
                <th style={{ width: 72, textAlign: 'right', background: '#9f1239' }}>Disc</th>
                <th style={{ width: 96, textAlign: 'right', background: '#0f172a' }}>Line Total</th>
                <th style={{ width: 36, textAlign: 'center' }}>Del</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line, idx) => {
                const hasPack = Boolean(line.packSizeBase && line.packSizeBase > 1 && !line.allowDecimalQty);
                const isPack = hasPack && line.mode === 'PACK';
                const lineNet = computed.lineTotals.get(line.key) ?? 0n;
                const isSelected = selectedKey === line.key;

                return (
                  <tr
                    key={line.key}
                    onClick={() => setSelectedKey(line.key)}
                    className={isSelected ? 'pos-bill-row-active' : undefined}
                  >
                    <td className="tabular-nums" style={{ textAlign: 'center', fontWeight: 700, fontSize: 12 }}>
                      {idx + 1})
                    </td>
                    <td className="mono" style={{ fontSize: 11.5, fontWeight: 700, color: '#0369a1' }}>
                      {line.code}
                    </td>
                    <td>
                      <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>{line.name}</div>
                      <div style={{ fontSize: 11, color: '#64748b' }}>
                        In Stock: {line.availableQtyDisplay}
                        {isPack && line.packSizeBase && (
                          <strong style={{ color: '#15803d', marginLeft: 8 }}>
                            · Adding: +{(parseInt(line.qtyInput, 10) || 0) * line.packSizeBase} {line.unitLabel}
                          </strong>
                        )}
                      </div>
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '3px 5px' }}
                          onClick={() => {
                            const cur = parseFloat(line.qtyInput) || 1;
                            const next = Math.max(1, Math.floor(cur) - 1);
                            setLines((prev) =>
                              prev.map((l) => (l.key === line.key ? { ...l, qtyInput: String(next) } : l)),
                            );
                          }}
                        >
                          <Minus size={11} />
                        </button>
                        <input
                          ref={(el) => {
                            cellInputRefs.current[`${idx}:0`] = el;
                          }}
                          type="text"
                          inputMode={line.allowDecimalQty && !isPack ? 'decimal' : 'numeric'}
                          className="tabular-nums"
                          style={{
                            width: 48,
                            textAlign: 'center',
                            fontWeight: 700,
                            fontSize: 13,
                            padding: '3px 4px',
                            border: '1px solid var(--border-strong)',
                            borderRadius: 4,
                            background: '#ffffff',
                            fontFamily: 'inherit',
                          }}
                          value={line.qtyInput}
                          onFocus={(e) => {
                            setSelectedKey(line.key);
                            e.currentTarget.select();
                          }}
                          onKeyDown={(e) => {
                            handleCellArrowNav(e, idx, 0);
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              searchInputRef.current?.focus();
                            }
                          }}
                          onChange={(e) => {
                            const cleaned =
                              line.allowDecimalQty && !isPack
                                ? e.target.value.replace(/[^\d.]/g, '')
                                : e.target.value.replace(/[^\d]/g, '');
                            setLines((prev) =>
                              prev.map((l) => (l.key === line.key ? { ...l, qtyInput: cleaned } : l)),
                            );
                          }}
                        />
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '3px 5px' }}
                          onClick={() => {
                            const cur = parseFloat(line.qtyInput) || 0;
                            const next = Math.floor(cur) + 1;
                            setLines((prev) =>
                              prev.map((l) => (l.key === line.key ? { ...l, qtyInput: String(next) } : l)),
                            );
                          }}
                        >
                          <Plus size={11} />
                        </button>
                        {hasPack ? (
                          <select
                            value={line.mode}
                            onChange={(e) => {
                              const nextMode = e.target.value as 'UNIT' | 'PACK';
                              const packSz = line.packSizeBase || 1;
                              const curCost = tryParsePkrToPaisa(line.costPkr);
                              let nextCost = line.costPkr;
                              if (curCost !== null && curCost > 0n) {
                                if (nextMode === 'PACK' && line.mode === 'UNIT') {
                                  nextCost = paisaToEditablePkr((curCost * BigInt(packSz)).toString());
                                } else if (nextMode === 'UNIT' && line.mode === 'PACK') {
                                  nextCost = paisaToEditablePkr((curCost / BigInt(packSz)).toString());
                                }
                              }
                              setLines((prev) =>
                                prev.map((l) =>
                                  l.key === line.key
                                    ? { ...l, mode: nextMode, costPkr: nextCost }
                                    : l,
                                ),
                              );
                            }}
                            style={{
                              padding: '3px 4px',
                              fontSize: 11.5,
                              fontWeight: 700,
                              borderRadius: 4,
                              border: `1px solid ${isPack ? '#d97706' : '#94a3b8'}`,
                              background: isPack ? '#fffbeb' : '#f8fafc',
                              color: isPack ? '#92400e' : '#0f172a',
                              cursor: 'pointer',
                              fontFamily: 'inherit',
                            }}
                          >
                            <option value="UNIT">{line.unitLabel}</option>
                            <option value="PACK">
                              {line.packUnitLabel || 'Box'} ({line.packSizeBase})
                            </option>
                          </select>
                        ) : (
                          <span style={{ fontSize: 11.5, fontWeight: 700, color: '#475569', paddingLeft: 2 }}>
                            {line.unitLabel}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ background: '#fffbeb' }}>
                      <CurrencyInput
                        inputRef={(el) => {
                          cellInputRefs.current[`${idx}:1`] = el;
                        }}
                        label=""
                        compact
                        placeholder={isPack ? 'Box cost' : 'Unit cost'}
                        value={line.costPkr}
                        required
                        onKeyDown={(e) => {
                          handleCellArrowNav(e, idx, 1);
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            searchInputRef.current?.focus();
                          }
                        }}
                        onChange={(val) =>
                          setLines((prev) =>
                            prev.map((l) => (l.key === line.key ? { ...l, costPkr: val } : l)),
                          )
                        }
                      />
                    </td>
                    <td style={{ background: '#eff6ff' }}>
                      <CurrencyInput
                        inputRef={(el) => {
                          cellInputRefs.current[`${idx}:2`] = el;
                        }}
                        label=""
                        compact
                        placeholder="Sale rate"
                        value={line.salePricePkr}
                        required={false}
                        onKeyDown={(e) => {
                          handleCellArrowNav(e, idx, 2);
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            searchInputRef.current?.focus();
                          }
                        }}
                        onChange={(val) =>
                          setLines((prev) =>
                            prev.map((l) => (l.key === line.key ? { ...l, salePricePkr: val } : l)),
                          )
                        }
                      />
                    </td>
                    <td style={{ background: '#fff1f2' }}>
                      <CurrencyInput
                        inputRef={(el) => {
                          cellInputRefs.current[`${idx}:3`] = el;
                        }}
                        label=""
                        compact
                        placeholder="0"
                        value={line.discountPkr}
                        required={false}
                        onKeyDown={(e) => {
                          handleCellArrowNav(e, idx, 3);
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            searchInputRef.current?.focus();
                          }
                        }}
                        onChange={(val) =>
                          setLines((prev) =>
                            prev.map((l) => (l.key === line.key ? { ...l, discountPkr: val } : l)),
                          )
                        }
                      />
                    </td>
                    <td className="tabular-nums" style={{ textAlign: 'right', fontWeight: 800, fontSize: 13.5, color: '#0f172a', background: '#f8fafc' }}>
                      {formatPaisaPlain(lineNet)}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '4px 6px', color: '#b91c1c' }}
                        onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {Array.from({ length: blankFillerRows }).map((_, fIdx) => (
                <tr key={`pblank-${fIdx}`} className="pos-bill-blank-row">
                  <td>&nbsp;</td>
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

        {/* Sub-Grid Strip */}
        <div className="pos-reg-midbar">
          <div style={{ display: 'flex', gap: 18, alignItems: 'center', fontSize: 13.5, fontWeight: 700, color: '#1e293b' }}>
            <span>Items: <strong>{lines.length}</strong></span>
            <span>Subtotal: <strong className="tabular-nums">{formatPaisaToDisplay(computed.subtotal)}</strong></span>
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
                onChange={setInvoiceDiscountPkr}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Dark-Teal Classic Purchase Footer */}
      <div className="pos-reg-footer">
        <div className="pos-reg-footer-main">
          {/* Left: Action Tiles */}
          <div className="pos-reg-tiles">
            <button
              type="button"
              className="pos-reg-tile pos-reg-tile-primary"
              style={{ width: 112 }}
              disabled={saving || lines.length === 0}
              onClick={() => void handleSaveAndConfirm()}
              title="Save Purchase, Add Stock & Record Cash Payment (F8)"
            >
              <CheckCircle2 size={22} />
              <span>{saving ? 'Saving...' : 'Save & Stock (F8)'}</span>
            </button>

            <button
              type="button"
              className="pos-reg-tile"
              style={{ width: 92 }}
              onClick={() => {
                setQuickProdError(null);
                setQuickProdOpen(true);
              }}
              title="Create a brand-new product right here & add to Purchase (F2)"
            >
              <PackagePlus size={22} color="#3730a3" />
              <span>+ Item (F2)</span>
            </button>

            <button
              type="button"
              className="pos-reg-tile"
              style={{ width: 88 }}
              onClick={() => {
                setQuickSupError(null);
                setQuickSupOpen(true);
              }}
              title="Add New Supplier"
            >
              <UserPlus size={22} color="#0f5c5c" />
              <span>+ Supplier</span>
            </button>

            <button
              type="button"
              className="pos-reg-tile"
              disabled={lines.length === 0 || saving}
              onClick={() => {
                setLines([]);
                setInvoiceDiscountPkr('');
                setCashPaidPkr('');
                setError(null);
                setSuccessMsg(null);
              }}
              title="Clear Purchase Sheet"
            >
              <Trash2 size={22} color="#b91c1c" />
              <span>Clear</span>
            </button>
          </div>

          {/* Right: Total Bill / Cash Paid / Supplier Udhaar Due */}
          <div className="pos-reg-totals">
            <div className="pos-reg-total-row">
              <span className="pos-reg-total-label">Total Bill Rs.</span>
              <div className="pos-reg-readout pos-reg-readout-total tabular-nums">
                {formatPaisaPlain(computed.grandTotal)}
              </div>
            </div>

            <div className="pos-reg-total-row">
              <span className="pos-reg-total-label">Cash Paid Rs.</span>
              <input
                ref={cashPaidInputRef}
                type="text"
                inputMode="decimal"
                className="pos-reg-cash-input tabular-nums"
                placeholder="0 (Udhaar)"
                value={cashPaidPkr}
                onChange={(e) => setCashPaidPkr(e.target.value.replace(/[^\d.]/g, ''))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && lines.length > 0 && !saving) {
                    e.preventDefault();
                    void handleSaveAndConfirm();
                  }
                }}
              />
            </div>

            <div className="pos-reg-total-row">
              <span className="pos-reg-total-label">Supplier Due Rs.</span>
              <div
                className="pos-reg-readout tabular-nums"
                style={{
                  color: computed.duePaisa > 0n ? '#b91c1c' : '#15803d',
                  background: computed.duePaisa > 0n ? '#fee2e2' : '#dcfce7',
                }}
              >
                {formatPaisaPlain(computed.duePaisa)}
              </div>
            </div>
          </div>
        </div>

        <div className="pos-reg-keys">
          <span>↑↓←→: Navigate Cells</span>
          <span>F2: + New Product</span>
          <span>F8: Save &amp; Add Stock</span>
          <span>F9: Scan / Search Item</span>
          <span>F12: Cash Paid</span>
        </div>
      </div>

      {/* Quick Add New Product Modal (Creates product & drops straight into Purchase Sheet!) */}
      <Modal
        open={quickProdOpen}
        title="Quick Add New Product (For Purchase)"
        onClose={() => !creatingProd && setQuickProdOpen(false)}
        maxWidth={500}
      >
        <form onSubmit={(e) => void handleQuickCreateProduct(e)} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
          {quickProdError && <div className="alert alert-error">{quickProdError}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: '0.7fr 1.6fr', gap: 8 }}>
            <div>
              <label className="field-label">Item # (Optional)</label>
              <input
                type="text"
                className="input mono"
                value={qpItemCode}
                onChange={(e) => setQpItemCode(e.target.value)}
                placeholder="Auto"
              />
            </div>
            <div>
              <label className="field-label">Product Name *</label>
              <input
                autoFocus
                type="text"
                className="input"
                required
                value={qpName}
                onChange={(e) => setQpName(e.target.value)}
                placeholder="e.g. Nestle Juice 1L"
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <CurrencyInput
              label="Khareed Cost (per pc/kg)"
              value={qpCostPkr}
              onChange={setQpCostPkr}
              required={false}
              placeholder="e.g. 220"
            />
            <CurrencyInput
              label="Retail / Sale Rate *"
              value={qpSalePkr}
              onChange={setQpSalePkr}
              required
              placeholder="e.g. 260"
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 0.85fr 0.95fr', gap: 8 }}>
            <div>
              <label className="field-label">Unit</label>
              <select
                className="input"
                value={qpUnitType}
                onChange={(e) => setQpUnitType(e.target.value as GroceryUnitType)}
              >
                <option value="PCS">Pieces (pcs)</option>
                <option value="KG">Kilogram (kg)</option>
                <option value="GRAM">Grams (g)</option>
                <option value="LITER">Liter (L)</option>
              </select>
            </div>
            <div>
              <label className="field-label">Pack Size</label>
              <input
                type="text"
                className="input"
                value={qpPackSize}
                onChange={(e) => setQpPackSize(e.target.value)}
                placeholder="e.g. 6 / 12"
              />
            </div>
            <div>
              <label className="field-label">Pack Type</label>
              <select
                className="input"
                value={qpPackLabel}
                onChange={(e) => {
                  const v = e.target.value;
                  setQpPackLabel(v);
                  if (v === 'Dozen' && !qpPackSize.trim()) setQpPackSize('12');
                }}
              >
                <option value="Box">Box</option>
                <option value="Pet">Pet (Bottles)</option>
                <option value="Packet">Packet</option>
                <option value="Carton">Carton</option>
                <option value="Dozen">Dozen (12)</option>
                <option value="Bori">Bori</option>
              </select>
            </div>
          </div>

          <div>
            <label className="field-label">Barcode (Optional — Scan or Type)</label>
            <input
              type="text"
              className="input mono"
              value={qpBarcode}
              onChange={(e) => setQpBarcode(e.target.value)}
              placeholder="Scan barcode..."
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn" disabled={creatingProd} onClick={() => setQuickProdOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={creatingProd}>
              {creatingProd ? 'Adding...' : 'Create & Add to Purchase'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Add Supplier Modal */}
      <Modal
        open={quickSupOpen}
        title="Quick Add Supplier"
        onClose={() => !creatingSup && setQuickSupOpen(false)}
        maxWidth={400}
      >
        <form onSubmit={(e) => void handleQuickCreateSupplier(e)} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {quickSupError && <div className="alert alert-error">{quickSupError}</div>}
          <div>
            <label className="field-label">Supplier / Agency Name *</label>
            <input
              autoFocus
              type="text"
              className="input"
              required
              value={newSupName}
              onChange={(e) => setNewSupName(e.target.value)}
              placeholder="e.g. Pepsi Agency / Al-Madina Traders"
            />
          </div>
          <div>
            <label className="field-label">Phone (Optional)</label>
            <input
              type="text"
              className="input"
              value={newSupPhone}
              onChange={(e) => setNewSupPhone(e.target.value)}
              placeholder="e.g. 0300-1234567"
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" disabled={creatingSup} onClick={() => setQuickSupOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={creatingSup}>
              {creatingSup ? 'Adding...' : 'Add Supplier'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
