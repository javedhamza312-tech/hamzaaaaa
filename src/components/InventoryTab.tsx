import React, { Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { DateField } from './DateField';
import { confirmAndDelete, confirmDelete } from '../lib/confirmDelete';
import {
  AlertTriangle,
  ArrowLeftRight,
  Barcode,
  Boxes,
  Camera,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  PackageMinus,
  PackagePlus,
  PackageX,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { WarehouseStockPanel } from './WarehouseStockPanel';
import { BarcodeLabelsPanel } from './BarcodeLabelsPanel';
import { ProductScreen } from './ProductScreen';
const ManufacturingJournal = React.lazy(() => import('./ManufacturingJournal'));
import { takeNewItemRequest } from '../lib/firstSteps';
import { computeWarehouseStock, defaultWarehouseName, isService, SERVICE_CATEGORY } from '../lib/accountingEngine';
import { productLedger } from '../lib/productActivity';
import { useBook, useFormatDate } from '../context/BookContext';
import { useSubPage } from '../lib/useSubPage';
import { computeInventoryValuation, formatCurrency, formatNumber } from '../lib/accountingEngine';
import { compressProductThumbDataUrl } from '../lib/brandingStorage';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import { EDIT_REASON } from '../lib/correctVoucher';
import {
  cancelVoucherWithReversal,
  createProductCategory,
  deleteProduct,
  deleteProductCategory,
  recordStockMovement,
  saveProduct,
} from '../services/firestoreService';
import { takeStockEntryEdit } from '../lib/pendingStockEdit';
import { Product, round2, StockMovement, todayISO, Voucher } from '../types/accounting';
import { stripCostNote } from '../lib/costing';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { NumericInput } from './NumericInput';
import { ENTRY_CHIP, ENTRY_INPUT, EntryRow, EntryScreen, EntrySection } from './EntryScreen';
import { BackCloses } from '../lib/useBackToClose';
import { HeroStat, LIST_ROW_LAZY, TabHeader } from './TabHeader';

type InvSubTab = 'products' | 'units' | 'services' | 'labels' | 'warehouses' | 'categories' | 'movements' | 'alerts' | 'valuation' | 'ledger';
const MORE_TABS: [InvSubTab, string][] = [
  ['categories', 'Categories'],
  ['labels', 'Barcode Labels'],
  ['movements', 'Stock Ops & Audit'],
  ['alerts', 'Alerts'],
  ['valuation', 'Valuation (FIFO/Avg)'],
  ['ledger', 'Product Ledger'],
];

type StockStatusFilter = 'all' | 'in_stock' | 'low' | 'out' | 'over' | 'expiring';

function daysUntilExpiry(expiryDate?: string): number | null {
  if (!expiryDate || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return null;
  const now = new Date(`${todayISO()}T00:00:00Z`).getTime();
  const exp = new Date(`${expiryDate}T00:00:00Z`).getTime();
  if (!Number.isFinite(exp)) return null;
  return Math.floor((exp - now) / 86400000);
}

export const InventoryTab: React.FC = () => {
  const formatDate = useFormatDate();
  const {
    activeBusinessId,
    can,
    business,
    accounts,
    products,
    categories,
    warehouses,
    taxRates,
    stockMovements,
    vouchers,
    setActiveTab,
    t,
    inventoryValuationMethod,
  } = useBook();
  const stockProducts = useMemo(() => products.filter((p) => !isService(p)), [products]);
  const services = useMemo(() => products.filter(isService), [products]);
  const [openId, setOpenId] = useState('');
  const [unitFilter, setUnitFilter] = useState('');
  const [serviceForm, setServiceForm] = useState(false);
  const [moveError, setMoveError] = useState('');
  /** Reference of the entry being corrected (already cancelled), shown at the top of the form. */
  const [moveAgain, setMoveAgain] = useState<string | null>(null);
  /** The saved entry being corrected: it is replaced only when the corrected one is saved. */
  const [moveReplacing, setMoveReplacing] = useState<{ movement: StockMovement; voucher: Voucher } | null>(null);
  const [editingManufacturing, setEditingManufacturing] = useState<Voucher | null>(null);
  const [subTab, setSubTab] = useSubPage<InvSubTab>('inventory', 'products');
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>('all');

  // Product Form Modal
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [pName, setPName] = useState('');
  const [pVariant, setPVariant] = useState('');
  const [pSku, setPSku] = useState('');
  const [pBarcode, setPBarcode] = useState('');
  const [pCategory, setPCategory] = useState('');
  const [pUnit, setPUnit] = useState('Pcs');
  const [pSecondaryUnit, setPSecondaryUnit] = useState('');
  const [pConversionFactor, setPConversionFactor] = useState('');
  const [pPurchaseRate, setPPurchaseRate] = useState('0');
  const [pSaleRate, setPSaleRate] = useState('0');
  const [pWholesaleRate, setPWholesaleRate] = useState('0');
  const [pTaxRateId, setPTaxRateId] = useState('');
  const [pOpeningStock, setPOpeningStock] = useState('0');
  const [pMinStock, setPMinStock] = useState('5');
  const [pMaxStock, setPMaxStock] = useState('0');
  const [pBatchNumber, setPBatchNumber] = useState('');
  const [pExpiryDate, setPExpiryDate] = useState('');
  const [pSerialsText, setPSerialsText] = useState('');
  const [pValuationMethod, setPValuationMethod] = useState<'weighted_avg' | 'fifo'>('weighted_avg');
  const [pImageUrl, setPImageUrl] = useState('');
  const [pLocation, setPLocation] = useState('Main Warehouse');
  const [savingProduct, setSavingProduct] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const productFormRef = useRef<HTMLFormElement | null>(null);
  const moveFormRef = useRef<HTMLFormElement | null>(null);

  // Barcode Scanner
  const [scannerMode, setScannerMode] = useState<'search' | 'product_field' | null>(null);

  // Stock Operation Modal
  const [moveModalType, setMoveModalType] = useState<
    'in' | 'out' | 'adjustment' | 'transfer' | 'damaged' | 'count' | null
  >(null);
  const [moveProductId, setMoveProductId] = useState('');
  const [moveQty, setMoveQty] = useState('1');
  const [movePhysicalCount, setMovePhysicalCount] = useState('0');
  const [moveRate, setMoveRate] = useState('0');
  const [moveDate, setMoveDate] = useState(todayISO());
  const [moveFromLoc, setMoveFromLoc] = useState('Main Warehouse');
  const [moveToLoc, setMoveToLoc] = useState('Branch Store');
  const [moveBatch, setMoveBatch] = useState('');
  const [moveExpiry, setMoveExpiry] = useState('');
  const [moveSerial, setMoveSerial] = useState('');
  const [moveNotes, setMoveNotes] = useState('');
  const [savingMove, setSavingMove] = useState(false);

  // Valuation comparison override
  const [valuationViewMethod, setValuationViewMethod] = useState<'product_default' | 'weighted_avg' | 'fifo'>(
    'product_default'
  );

  // Category Input
  const [newCatName, setNewCatName] = useState('');

  // Product Ledger Selector
  const [ledgerProductId, setLedgerProductId] = useState('');
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  const currency = business?.currency || 'PKR';

  const stockAlerts = useMemo(() => {
    const outOfStock = stockProducts.filter((p) => p.currentStock <= 0);
    const lowStock = stockProducts.filter((p) => p.currentStock > 0 && p.currentStock <= p.minStock);
    const overStock = stockProducts.filter(
      (p) => (p.maxStock || 0) > 0 && p.currentStock > (p.maxStock || 0)
    );
    const expiringSoon = stockProducts.filter((p) => {
      const days = daysUntilExpiry(p.expiryDate);
      return days !== null && days <= 30;
    });
    const uniqueAlertIds = new Set([
      ...outOfStock.map((p) => p.id),
      ...lowStock.map((p) => p.id),
      ...overStock.map((p) => p.id),
      ...expiringSoon.map((p) => p.id),
    ]);
    return {
      outOfStock,
      lowStock,
      overStock,
      expiringSoon,
      totalAlerts: uniqueAlertIds.size,
    };
  }, [stockProducts]);

  const deferredSearch = useDeferredValue(search);
  const filteredProducts = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const matches = stockProducts.filter((p) => {
      if (unitFilter && p.unit !== unitFilter) return false;
      if (catFilter !== 'All' && (p.category || 'Uncategorized') !== catFilter) return false;
      if (statusFilter === 'out' && p.currentStock > 0) return false;
      if (statusFilter === 'low' && (p.currentStock <= 0 || p.currentStock > p.minStock)) return false;
      if (statusFilter === 'in_stock' && p.currentStock <= p.minStock) return false;
      if (statusFilter === 'over' && !((p.maxStock || 0) > 0 && p.currentStock > (p.maxStock || 0))) {
        return false;
      }
      if (statusFilter === 'expiring') {
        const d = daysUntilExpiry(p.expiryDate);
        if (d === null || d > 30) return false;
      }
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !(p.variant || '').toLowerCase().includes(q) &&
        !(p.sku || '').toLowerCase().includes(q) &&
        !(p.barcode || '').toLowerCase().includes(q) &&
        !(p.batchNumber || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return matches.sort((a, b) => a.name.localeCompare(b.name));
  }, [stockProducts, unitFilter, catFilter, statusFilter, deferredSearch]);

  const units = useMemo(() => {
    const byUnit = new Map<string, { items: number; conversions: Set<string> }>();
    for (const p of products) {
      const entry = byUnit.get(p.unit) || { items: 0, conversions: new Set<string>() };
      if (!isService(p)) entry.items++;
      if (p.secondaryUnit && p.conversionFactor) {
        entry.conversions.add(`1 ${p.secondaryUnit} = ${p.conversionFactor} ${p.unit}`);
      }
      byUnit.set(p.unit, entry);
    }
    return [...byUnit].sort((a, b) => a[0].localeCompare(b[0]));
  }, [products]);

  const valuationData = useMemo(
    () =>
      computeInventoryValuation(
        stockProducts,
        stockMovements,
        valuationViewMethod === 'product_default' ? inventoryValuationMethod : valuationViewMethod,
        vouchers
      ),
    [stockProducts, stockMovements, valuationViewMethod, inventoryValuationMethod, vouchers]
  );

  const retailTotal = useMemo(
    () => round2(stockProducts.reduce((s, p) => s + Math.max(0, p.currentStock) * p.saleRate, 0)),
    [stockProducts]
  );

  const productLedgerRows = useMemo(() => {
    const targetId = ledgerProductId || stockProducts[0]?.id || '';
    const prod = stockProducts.find((p) => p.id === targetId);
    return { prod: prod || null, rows: prod ? productLedger(prod.id, stockMovements) : [] };
  }, [ledgerProductId, stockProducts, stockMovements]);

  const selectedMoveProduct = useMemo(
    () => products.find((p) => p.id === moveProductId) || null,
    [products, moveProductId]
  );

  // "Add an item" on the dashboard's first steps lands straight on the new item form.
  useEffect(() => {
    if (takeNewItemRequest() && can('manageInventory')) openAddProduct();
    // Once, when the tab opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openAddProduct = (prefillBarcode = '', service = false) => {
    setServiceForm(service);
    setEditingProduct(null);
    setPName('');
    setPVariant('');
    setPSku('');
    setPBarcode(prefillBarcode);
    setPCategory(service ? SERVICE_CATEGORY : categories.find((c) => c.name !== SERVICE_CATEGORY)?.name || '');
    setPUnit('Pcs');
    setPSecondaryUnit('');
    setPConversionFactor('');
    setPPurchaseRate('0');
    setPSaleRate('0');
    setPWholesaleRate('0');
    setPTaxRateId('');
    setPOpeningStock('0');
    setPMinStock(service ? '0' : '5');
    setPMaxStock('0');
    setPBatchNumber('');
    setPExpiryDate('');
    setPSerialsText('');
    setPValuationMethod('weighted_avg');
    setPImageUrl('');
    setPLocation(warehouses[0]?.name || 'Main Warehouse');
    setFormError(null);
    setProductModalOpen(true);
  };

  const openEditProduct = (p: Product) => {
    setServiceForm(isService(p));
    setEditingProduct(p);
    setPName(p.name);
    setPVariant(p.variant || '');
    setPSku(p.sku || '');
    setPBarcode(p.barcode || '');
    setPCategory(p.category || '');
    setPUnit(p.unit);
    setPSecondaryUnit(p.secondaryUnit || '');
    setPConversionFactor(p.conversionFactor ? String(p.conversionFactor) : '');
    setPPurchaseRate(String(p.purchaseRate));
    setPSaleRate(String(p.saleRate));
    setPWholesaleRate(String(p.wholesaleRate || 0));
    setPTaxRateId(p.taxRateId || '');
    setPOpeningStock(String(p.openingStock));
    setPMinStock(String(p.minStock));
    setPMaxStock(String(p.maxStock || 0));
    setPBatchNumber(p.batchNumber || '');
    setPExpiryDate(p.expiryDate || '');
    setPSerialsText((p.serialNumbers || []).join(', '));
    setPValuationMethod(p.valuationMethod || 'weighted_avg');
    setPImageUrl(p.imageUrl || '');
    setPLocation(p.location || 'Main Warehouse');
    setFormError(null);
    setProductModalOpen(true);
  };

  const handleProductImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);
    try {
      const thumb = await compressProductThumbDataUrl(file);
      setPImageUrl(thumb);
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err, 'Could not process product photo.'));
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !pName.trim() || !can('manageInventory')) return;
    setSavingProduct(true);
    setFormError(null);
    try {
      const serialNumbers = pSerialsText
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await saveProduct(activeBusinessId, {
        id: editingProduct?.id,
        name: pName,
        variant: pVariant,
        sku: pSku,
        barcode: pBarcode,
        category: pCategory,
        unit: pUnit,
        secondaryUnit: pSecondaryUnit,
        conversionFactor: Number(pConversionFactor) > 0 ? Number(pConversionFactor) : undefined,
        imageUrl: pImageUrl,
        purchaseRate: Number(pPurchaseRate) || 0,
        saleRate: Number(pSaleRate) || 0,
        wholesaleRate: Number(pWholesaleRate) || 0,
        taxRateId: pTaxRateId,
        openingStock: Number(pOpeningStock) || 0,
        currentStock: editingProduct ? editingProduct.currentStock : Number(pOpeningStock) || 0,
        minStock: Number(pMinStock) || 0,
        maxStock: Number(pMaxStock) || 0,
        batchNumber: pBatchNumber,
        expiryDate: pExpiryDate,
        serialNumbers,
        valuationMethod: pValuationMethod,
        location: pLocation,
      });
      setProductModalOpen(false);
    } catch (err) {
      // Larger photos need the matching firestore.rules to be published; say how to carry on.
      const hint = pImageUrl.length > 1200 ? ' If it keeps failing, press Clear to save without the photo.' : '';
      setFormError(getFriendlyErrorMessage(err, 'Failed to save product.') + hint);
    } finally {
      setSavingProduct(false);
    }
  };

  // "Edit" pressed on a stock entry in Transactions: open that entry on its item, ready to change.
  const [handedOver] = useState<Voucher | null>(() => takeStockEntryEdit());
  const handedDone = useRef(false);
  useEffect(() => {
    if (!handedOver || handedDone.current) return;
    const entry = stockMovements.find((m) => m.voucherId === handedOver.id);
    const target = entry && stockProducts.find((p) => p.id === entry.productId);
    if (!entry || !target) return;
    handedDone.current = true;
    setOpenId(target.id);
    if (entry.movementType === 'in' || entry.movementType === 'out' || entry.movementType === 'damaged' || entry.movementType === 'adjustment') {
      openStockMove(entry.movementType, target, entry);
      setMoveReplacing({ movement: entry, voucher: vouchers.find((x) => x.id === handedOver.id) || handedOver });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handedOver, stockMovements, stockProducts]);
  const openStockMove = (
    type: 'in' | 'out' | 'adjustment' | 'transfer' | 'damaged' | 'count',
    prod?: Product,
    /** Details of an entry being corrected: the old entry is already cancelled. */
    again?: StockMovement
  ) => {
    const target = prod || stockProducts[0];
    if (!target) {
      setBannerNotice('Please add at least one product first before recording a stock movement.');
      return;
    }
    setBannerNotice(null);
    setMoveError('');
    setMoveModalType(type);
    setMoveProductId(target.id);
    setMoveQty('1');
    setMovePhysicalCount(String(target.currentStock));
    setMoveRate(String(target.purchaseRate));
    setMoveDate(todayISO());
    const home = defaultWarehouseName(warehouses);
    setMoveFromLoc(home);
    setMoveToLoc(warehouses.find((w) => w.name !== home)?.name || '');
    if (type === 'count') {
      const inHome = computeWarehouseStock({ product: target, movements: stockMovements, defaultWarehouse: home }).get(home) || 0;
      setMovePhysicalCount(String(inHome));
    }
    setMoveBatch(target.batchNumber || '');
    setMoveExpiry(target.expiryDate || '');
    setMoveSerial('');
    setMoveNotes('');
    setMoveAgain(null);
    setMoveReplacing(null);
    if (again) {
      setMoveQty(String(again.quantity));
      setMoveRate(String(again.rate));
      setMoveDate(again.date);
      setMoveFromLoc(again.toLocation || again.fromLocation || home);
      setMoveBatch(again.batchNumber || '');
      setMoveExpiry(again.expiryDate || '');
      setMoveSerial(again.serialNumber || '');
      setMoveNotes(stripCostNote(again.notes));
      setMoveAgain(again.voucherNumber || 'the old entry');
    }
  };

  const warehouseNames = [...new Set([defaultWarehouseName(warehouses), ...warehouses.map((w) => w.name)])];
  const moveProduct = products.find((p) => p.id === moveProductId);
  const moveSplit = moveProduct
    ? computeWarehouseStock({ product: moveProduct, movements: stockMovements, defaultWarehouse: defaultWarehouseName(warehouses) })
    : new Map<string, number>();
  const countSystemStock = moveSplit.get(moveFromLoc) || 0;

  const handleSaveMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !moveModalType || !can('manageInventory')) return;
    const prod = products.find((p) => p.id === moveProductId);
    if (!prod) return;
    // When an entry is being corrected, its own effect goes away first, so the stock to compare with is what is left without it.
    const old = moveReplacing?.movement;
    const withoutOld = !old
      ? 0
      : old.movementType === 'in'
        ? -Math.abs(old.quantity)
        : old.movementType === 'out' || old.movementType === 'damaged'
          ? Math.abs(old.quantity)
          : -(Number(old.quantity) || 0);
    const stockNow = prod.currentStock + withoutOld;
    // Taking out more than is there is nearly always a typing slip, so it is asked first.
    const takenOut =
      moveModalType === 'out' || moveModalType === 'damaged'
        ? Math.abs(Number(moveQty) || 0)
        : moveModalType === 'adjustment'
          ? -(Number(moveQty) || 0)
          : 0;
    if (
      takenOut > 0 &&
      takenOut > stockNow + 0.0001 &&
      !(await confirmDelete(
        `Only ${round2(stockNow)} ${prod.unit} of "${prod.name}" is in stock. Take out ${takenOut} anyway? Stock will become negative.`
      ))
    ) {
      return;
    }
    setSavingMove(true);
    setMoveError('');
    try {
      // Only now is the old entry replaced (if the form was closed instead, nothing was changed).
      if (moveReplacing && moveReplacing.voucher.status !== 'cancelled') {
        await cancelVoucherWithReversal(activeBusinessId, moveReplacing.voucher, EDIT_REASON);
        setMoveReplacing({ ...moveReplacing, voucher: { ...moveReplacing.voucher, status: 'cancelled' } });
      }
      const res = await recordStockMovement(activeBusinessId, {
        product: prod,
        movementType: moveModalType,
        quantity: moveModalType === 'count' ? Number(movePhysicalCount) || 0 : Number(moveQty) || 0,
        physicalCount: moveModalType === 'count' ? Number(movePhysicalCount) || 0 : undefined,
        rate: Number(moveRate) || 0,
        date: moveDate,
        // Manual operations apply to one warehouse; only a transfer has two.
        fromLocation: moveFromLoc,
        toLocation: moveModalType === 'transfer' ? moveToLoc : moveFromLoc,
        defaultWarehouse: defaultWarehouseName(warehouses),
        batchNumber: moveBatch,
        expiryDate: moveExpiry,
        serialNumber: moveSerial,
        notes: moveNotes,
        accounts,
        // Journal vouchers need posting rights; without them only the quantity is recorded
        // (reports still reconcile stock value from the product valuation).
        postToLedger: can('postJournals') || can('createInvoices'),
        closedThroughDate: business?.closedThroughDate,
      });
      setMoveModalType(null);
      setBannerNotice(
        `Stock ${moveModalType} recorded for ${prod.name}.` +
          (res.ledgerPosted ? ' Inventory value change posted to the ledger.' : '')
      );
    } catch (err) {
      // Shown in the form: a message behind it would not be seen.
      setMoveError(getFriendlyErrorMessage(err, 'Failed to record stock movement.'));
    } finally {
      setSavingMove(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBusinessId || !newCatName.trim() || !can('manageInventory')) return;
    if (newCatName.trim().toLowerCase() === SERVICE_CATEGORY.toLowerCase()) {
      setBannerNotice('"Service" is used for services: add those from the Service tab.');
      return;
    }
    try {
      await createProductCategory(activeBusinessId, newCatName.trim());
      setNewCatName('');
    } catch (err) {
      setBannerNotice(getFriendlyErrorMessage(err, 'Failed to add category.'));
    }
  };

  const handleBarcodeDetected = (code: string) => {
    if (scannerMode === 'product_field') {
      setPBarcode(code);
      setScannerMode(null);
      return;
    }
    setSearch(code);
    setSubTab('products');
    setStatusFilter('all');
    setCatFilter('All');
    setScannerMode(null);
    const matched = products.find((p) => (p.barcode || '').toLowerCase() === code.toLowerCase());
    if (!matched) {
      setBannerNotice(`No product matched barcode "${code}". Click + Add Product to create one with this barcode.`);
    } else {
      setBannerNotice(`Matched barcode ${code}: ${matched.name} (${matched.currentStock} ${matched.unit})`);
    }
  };

  return (
    <div className="space-y-4">
      {bannerNotice && (
        <div className="bg-orange-50 border border-orange-200 text-orange-800 text-xs rounded px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span>{bannerNotice}</span>
          <button onClick={() => setBannerNotice(null)} className="font-bold underline cursor-pointer shrink-0">
            Dismiss
          </button>
        </div>
      )}

      <TabHeader
        title={t.tabs.inventory}
        action={
          can('manageInventory') && (subTab === 'products' || subTab === 'services')
            ? {
                label: subTab === 'services' ? 'Add Service' : 'Add Product',
                onClick: () =>
                  openAddProduct(
                    subTab === 'products' && /^\d{4,}$/.test(search.trim()) ? search.trim() : '',
                    subTab === 'services'
                  ),
              }
            : undefined
        }
        tabs={[
          ['products', 'Inventory Item'],
          ['units', 'Units Of Measure'],
          ['services', 'Service'],
          ['warehouses', 'Warehouse'],
          ['more', stockAlerts.totalAlerts > 0 ? `More (${stockAlerts.totalAlerts})` : 'More'],
        ]}
        selected={MORE_TABS.some(([k]) => k === subTab) ? 'more' : subTab}
        onSelect={(key) => {
          if (key !== 'more') setSubTab(key as InvSubTab);
          else if (!MORE_TABS.some(([k]) => k === subTab)) setSubTab('categories');
        }}
        hero={
          subTab === 'products' ? (
            <div className="grid grid-cols-3 gap-2" data-testid="stock-summary">
              {(
                [
                  ['Stock value', formatCurrency(computeInventoryValuation(stockProducts, stockMovements, inventoryValuationMethod, vouchers).totalSelectedValue, currency), 'all'],
                  ['Low stock', String(stockAlerts.lowStock.length), 'low'],
                  ['Out of stock', String(stockAlerts.outOfStock.length), 'out'],
                ] as const
              ).map(([label, value, filter]) => (
                <HeroStat key={label} label={label} value={value} onClick={() => setStatusFilter(filter as StockStatusFilter)} />
              ))}
            </div>
          ) : null
        }
      />

      {MORE_TABS.some(([key]) => key === subTab) && (
        <div className="flex gap-1.5 overflow-x-auto">
          {MORE_TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap cursor-pointer ${
                subTab === key ? 'bg-[#087C46] text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              {label}
              {key === 'alerts' ? ` (${stockAlerts.totalAlerts})` : ''}
            </button>
          ))}
        </div>
      )}

      {subTab === 'warehouses' && <WarehouseStockPanel onTransfer={(p) => openStockMove('transfer', p)} />}

      {subTab === 'labels' && <BarcodeLabelsPanel />}

      {/* ITEM LIST */}
      {subTab === 'products' && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Name, SKU, Barcode..."
                aria-label="Search items"
                className="w-full ps-9 pe-3 min-h-[44px] text-sm border border-slate-200 rounded-2xl bg-white"
              />
            </div>
            <button
              type="button"
              onClick={() => setScannerMode('search')}
              aria-label="Scan Barcode"
              title="Scan Barcode"
              className="w-11 h-11 border border-slate-200 bg-white rounded-2xl flex items-center justify-center cursor-pointer"
            >
              <Camera className="w-4 h-4 text-[#087C46]" />
            </button>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StockStatusFilter)}
              aria-label="Stock filter"
              className="min-h-[44px] border border-slate-200 rounded-2xl px-2 text-xs bg-white"
            >
              <option value="all">All stock</option>
              <option value="in_stock">Healthy Stock</option>
              <option value="low">Low Stock ({stockAlerts.lowStock.length})</option>
              <option value="out">Out of Stock ({stockAlerts.outOfStock.length})</option>
              <option value="over">Overstock ({stockAlerts.overStock.length})</option>
              <option value="expiring">Expiring in 30 days ({stockAlerts.expiringSoon.length})</option>
            </select>
            {categories.length > 0 && (
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                aria-label="Category filter"
                className="min-h-[44px] border border-slate-200 rounded-2xl px-2 text-xs bg-white"
              >
                <option value="All">All Categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {unitFilter && (
            <button
              type="button"
              onClick={() => setUnitFilter('')}
              className="px-3 py-1 rounded-full bg-emerald-100 text-[#087C46] text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              Unit: {unitFilter} <X className="w-3 h-3" />
            </button>
          )}

          {filteredProducts.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500 bg-white border border-slate-200 rounded-2xl">
              {stockProducts.length === 0 ? 'No items yet. Press + to add one.' : 'No items match.'}
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {filteredProducts.map((p) => {
                const low = p.minStock > 0 && p.currentStock <= p.minStock;
                const out = p.currentStock <= 0;
                const expDays = daysUntilExpiry(p.expiryDate);
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-item={p.name}
                    onClick={() => setOpenId(p.id)}
                    className={`min-w-0 min-h-[68px] bg-white border border-slate-200 rounded-2xl shadow-sm px-3 py-2.5 flex items-center gap-3 text-start hover:border-[#087C46] cursor-pointer ${LIST_ROW_LAZY}`}
                  >
                    {p.imageUrl ? (
                      <img src={p.imageUrl} alt="" className="w-11 h-11 rounded-2xl border border-slate-200 object-cover shrink-0" />
                    ) : (
                      <span className="w-11 h-11 shrink-0 rounded-2xl bg-emerald-50 text-[#087C46] flex items-center justify-center">
                        <Boxes className="w-5 h-5" />
                      </span>
                    )}
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-bold text-slate-900 truncate">
                        {p.name}
                        {p.variant ? ` · ${p.variant}` : ''}
                      </span>
                      <span className="block text-[11px] text-slate-500 truncate">
                        {p.category || 'Uncategorized'} · Sale {formatNumber(p.saleRate)}
                      </span>
                      {low && <span className="block text-[11px] font-semibold text-orange-600">Low stock</span>}
                      {expDays !== null && expDays <= 30 && (
                        <span className="block text-[11px] font-semibold text-red-600">
                          {expDays < 0 ? 'Expired' : `Expires in ${expDays} days`}
                        </span>
                      )}
                    </span>
                    <span
                      className={`shrink-0 max-w-[45%] break-words text-end rounded-xl px-2.5 py-1 text-sm font-bold font-mono-num ${
                        out ? 'bg-red-50 text-red-700' : low ? 'bg-orange-50 text-orange-700' : 'bg-emerald-50 text-[#087C46]'
                      }`}
                    >
                      {formatNumber(p.currentStock)} {p.unit}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* UNITS OF MEASURE */}
      {subTab === 'units' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 flex justify-between bg-slate-100 border-b border-slate-200 text-xs font-bold uppercase text-slate-500">
            <span>Unit</span>
            <span>Items</span>
          </div>
          {units.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">
              Units appear here when you give an item a unit (Pcs, kg, mt…).
            </p>
          ) : (
            <div className="divide-y divide-slate-200">
              {units.map(([unit, info]) => (
                <button
                  key={unit}
                  type="button"
                  onClick={() => {
                    setUnitFilter(unit);
                    setSearch('');
                    setCatFilter('All');
                    setStatusFilter('all');
                    setSubTab('products');
                  }}
                  className="w-full min-h-[56px] px-4 py-2 flex items-center gap-3 text-start hover:bg-slate-50 cursor-pointer"
                >
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">{unit}</span>
                    {info.conversions.size > 0 && (
                      <span className="block text-[11px] text-slate-500">{[...info.conversions].join(' · ')}</span>
                    )}
                  </span>
                  <span className="text-sm font-bold text-[#087C46]">{info.items}</span>
                  <ChevronRight className="w-5 h-5 text-slate-400 shrink-0 rtl:rotate-180" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SERVICES */}
      {subTab === 'services' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 flex justify-between bg-slate-100 border-b border-slate-200 text-xs font-bold uppercase text-slate-500">
            <span>Name</span>
            <span>Sale Rate</span>
          </div>
          {services.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">
              No services yet. Press + to add one (labour, freight…). A service has no stock.
            </p>
          ) : (
            <div className="divide-y divide-slate-200">
              {[...services]
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-item={p.name}
                    onClick={() => setOpenId(p.id)}
                    className="w-full min-h-[56px] px-4 py-2 flex items-center gap-3 text-start hover:bg-slate-50 cursor-pointer"
                  >
                    <span className="flex-1 min-w-0 text-sm font-semibold text-slate-900 truncate">{p.name}</span>
                    <span className="text-sm font-bold font-mono-num text-[#087C46]">
                      {formatNumber(p.saleRate)} / {p.unit}
                    </span>
                    <ChevronRight className="w-5 h-5 text-slate-400 shrink-0 rtl:rotate-180" />
                  </button>
                ))}
            </div>
          )}
        </div>
      )}

      {/* CATEGORIES */}
      {subTab === 'categories' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
          <form onSubmit={handleAddCategory} className="flex gap-2">
            <input
              type="text"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="New category name (e.g., Electronics, Groceries)"
              className="flex-1 border border-slate-300 rounded px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="px-4 py-2 bg-[#087C46] text-white text-xs font-semibold rounded cursor-pointer"
            >
              Add Category
            </button>
          </form>

          {categories.length === 0 ? (
            <p className="text-xs text-slate-500">No product categories added yet.</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded">
              {categories.map((c) => (
                <div key={c.id} className="px-3.5 py-2.5 flex items-center justify-between text-sm">
                  <span className="font-medium text-slate-800">{c.name}</span>
                  <button
                    onClick={() => activeBusinessId && can('manageInventory') && void confirmAndDelete(() => deleteProductCategory(activeBusinessId, c.id))}
                    className="text-red-600 hover:text-red-800 p-1 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* STOCK OPERATIONS & MOVEMENTS */}
      {subTab === 'movements' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-2xl p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            <button
              onClick={() => openStockMove('in')}
              className="py-2 px-3 bg-emerald-50 hover:bg-[#087C46] text-[#087C46] hover:text-white border border-emerald-200 rounded text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <PackagePlus className="w-4 h-4" /> Stock In
            </button>
            <button
              onClick={() => openStockMove('out')}
              className="py-2 px-3 bg-orange-50 hover:bg-orange-600 text-orange-700 hover:text-white border border-orange-200 rounded text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <PackageMinus className="w-4 h-4" /> Stock Out
            </button>
            <button
              onClick={() => openStockMove('adjustment')}
              className="py-2 px-3 bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 rounded text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <SlidersHorizontal className="w-4 h-4" /> Adjustment
            </button>
            <button
              onClick={() => openStockMove('transfer')}
              className="py-2 px-3 bg-slate-100 hover:bg-slate-700 text-slate-700 hover:text-white border border-slate-300 rounded text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4" /> Transfer
            </button>
            <button
              onClick={() => openStockMove('damaged')}
              className="py-2 px-3 bg-red-50 hover:bg-red-600 text-red-700 hover:text-white border border-red-200 rounded text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <PackageX className="w-4 h-4" /> Damaged
            </button>
            <button
              onClick={() => openStockMove('count')}
              className="py-2 px-3 bg-teal-50 hover:bg-teal-700 text-teal-800 hover:text-white border border-teal-200 rounded text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ClipboardCheck className="w-4 h-4" /> Stock Count
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            {stockMovements.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">{t.common.noRecords}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left">Date</th>
                      <th className="px-3 py-2 text-left">Product</th>
                      <th className="px-3 py-2 text-left">Type</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Rate</th>
                      <th className="px-3 py-2 text-left">Batch / Serial / Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stockMovements.map((m) => (
                      <tr key={m.id}>
                        <td className="px-3 py-2 whitespace-nowrap">{formatDate(m.date)}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">{m.productName}</td>
                        <td className="px-3 py-2 uppercase font-semibold text-slate-600">
                          {m.movementType.replace('_', ' ')}
                        </td>
                        <td className="px-3 py-2 text-right font-mono-num">{m.quantity}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatNumber(m.rate)}</td>
                        <td className="px-3 py-2 text-slate-500">
                          {m.voucherNumber ? `#${m.voucherNumber} ` : ''}
                          {m.batchNumber ? `Batch:${m.batchNumber} ` : ''}
                          {m.expiryDate ? `Exp:${m.expiryDate} ` : ''}
                          {m.serialNumber ? `SN:${m.serialNumber} ` : ''}
                          {m.fromLocation && m.toLocation
                            ? `${m.fromLocation} -> ${m.toLocation} `
                            : ''}
                          {stripCostNote(m.notes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* INVENTORY ALERTS (OUT OF STOCK / LOW / OVERSTOCK / EXPIRING) */}
      {subTab === 'alerts' && (
        <div className="space-y-3">
          {stockAlerts.totalAlerts === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              All inventory levels and expiry dates are healthy.
            </div>
          ) : (
            <>
              {(
                [
                  {
                    title: 'Out of Stock',
                    items: stockAlerts.outOfStock,
                    tone: 'text-red-700',
                    desc: (p: Product) => `Stock: ${p.currentStock} ${p.unit} (Min: ${p.minStock})`,
                    actionLabel: '+ Restock',
                  },
                  {
                    title: 'Low Stock Alerts',
                    items: stockAlerts.lowStock,
                    tone: 'text-orange-600',
                    desc: (p: Product) => `Stock: ${p.currentStock} ${p.unit} <= Min ${p.minStock}`,
                    actionLabel: '+ Restock',
                  },
                  {
                    title: 'Overstock Alerts',
                    items: stockAlerts.overStock,
                    tone: 'text-blue-700',
                    desc: (p: Product) =>
                      `Stock: ${p.currentStock} ${p.unit} > Max ${p.maxStock || 0}`,
                    actionLabel: 'Adjust',
                  },
                  {
                    title: 'Expiring Within 30 Days / Expired',
                    items: stockAlerts.expiringSoon,
                    tone: 'text-red-600',
                    desc: (p: Product) => {
                      const d = daysUntilExpiry(p.expiryDate);
                      return `Expiry: ${p.expiryDate} (${d !== null && d < 0 ? 'EXPIRED' : `${d} days left`}) · Batch: ${p.batchNumber || '-'}`;
                    },
                    actionLabel: 'Write-off',
                  },
                ] as const
              )
                .filter((grp) => grp.items.length > 0)
                .map((grp) => (
                  <div key={grp.title} className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 text-xs font-bold text-slate-700">
                      {grp.title} ({grp.items.length})
                    </div>
                    <div className="divide-y divide-slate-100">
                      {grp.items.map((p) => (
                        <div key={`${grp.title}_${p.id}`} className="px-4 py-3 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <AlertTriangle className={`w-4 h-4 shrink-0 ${grp.tone}`} />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 truncate">{p.name}</div>
                              <div className="text-xs text-slate-500">{grp.desc(p)}</div>
                            </div>
                          </div>
                          <button
                            onClick={() =>
                              openStockMove(
                                grp.actionLabel === 'Write-off'
                                  ? 'damaged'
                                  : grp.actionLabel === 'Adjust'
                                    ? 'adjustment'
                                    : 'in',
                                p
                              )
                            }
                            className="text-xs font-semibold text-[#087C46] hover:underline shrink-0 cursor-pointer"
                          >
                            {grp.actionLabel}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
            </>
          )}
        </div>
      )}

      {/* STOCK VALUATION (FIFO VS WEIGHTED AVG) */}
      {subTab === 'valuation' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-700">Valuation Method Comparison:</span>
            <div className="flex gap-1">
              {(
                [
                  ['product_default', 'Business Setting'],
                  ['weighted_avg', 'Force Weighted Avg'],
                  ['fifo', 'Force FIFO'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setValuationViewMethod(k)}
                  className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                    valuationViewMethod === k
                      ? 'bg-[#087C46] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-3">
              <div className="text-xs text-slate-500">Selected Valuation Cost</div>
              <div className="text-base font-bold font-mono-num text-slate-900 mt-1">
                {formatCurrency(valuationData.totalSelectedValue, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-3">
              <div className="text-xs text-slate-500">Weighted Avg Cost Value</div>
              <div className="text-base font-bold font-mono-num text-[#087C46] mt-1">
                {formatCurrency(valuationData.totalWeightedValue, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-3">
              <div className="text-xs text-slate-500">FIFO Cost Value</div>
              <div className="text-base font-bold font-mono-num text-blue-700 mt-1">
                {formatCurrency(valuationData.totalFifoValue, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-3">
              <div className="text-xs text-slate-500">Potential Sale Value</div>
              <div className="text-base font-bold font-mono-num text-emerald-700 mt-1">
                {formatCurrency(retailTotal, currency)}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-left">Product</th>
                  <th className="px-3 py-2 text-center">Method</th>
                  <th className="px-3 py-2 text-right">Stock Qty</th>
                  <th className="px-3 py-2 text-right">Weighted Avg</th>
                  <th className="px-3 py-2 text-right">FIFO Value</th>
                  <th className="px-3 py-2 text-right">Selected Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {valuationData.items.map((item) => (
                  <tr key={item.productId}>
                    <td className="px-3 py-2 font-medium">{item.productName}</td>
                    <td className="px-3 py-2 text-center uppercase text-[10px] font-bold text-slate-600">
                      {item.method === 'fifo' ? 'FIFO' : 'W.AVG'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num">{item.qtyOnHand}</td>
                    <td className="px-3 py-2 text-right font-mono-num">
                      {formatNumber(item.weightedAvgValue)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num text-blue-700">
                      {formatNumber(item.fifoValue)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono-num font-bold text-[#087C46]">
                      {formatNumber(item.selectedValue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PRODUCT LEDGER */}
      {subTab === 'ledger' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-3">
          <div className="flex items-center gap-2">
            <Boxes className="w-4 h-4 text-[#087C46]" />
            <select
              value={ledgerProductId || stockProducts[0]?.id || ''}
              onChange={(e) => setLedgerProductId(e.target.value)}
              className="flex-1 border border-slate-300 rounded px-3 py-1.5 text-sm bg-white"
            >
              {stockProducts.length === 0 && <option value="">No products available</option>}
              {stockProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (Current: {p.currentStock} {p.unit})
                </option>
              ))}
            </select>
          </div>

          {productLedgerRows.prod && (
            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-2.5 py-2 text-left">Date</th>
                    <th className="px-2.5 py-2 text-left">Movement</th>
                    <th className="px-2.5 py-2 text-left">Ref / Batch</th>
                    <th className="px-2.5 py-2 text-right">In / Out</th>
                    <th className="px-2.5 py-2 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {productLedgerRows.rows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center text-slate-400">
                        No stock movements recorded for this product
                      </td>
                    </tr>
                  ) : (
                    productLedgerRows.rows.map((r) => (
                      <tr key={r.id}>
                        <td className="px-2.5 py-1.5">{formatDate(r.date)}</td>
                        <td className="px-2.5 py-1.5 uppercase font-medium">
                          {r.movementType.replace('_', ' ')}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-500">
                          {[r.voucherNumber, r.batchNumber ? `B:${r.batchNumber}` : '', stripCostNote(r.notes)]
                            .filter(Boolean)
                            .join(' · ') || '-'}
                        </td>
                        <td
                          className={`px-2.5 py-1.5 text-right font-mono-num font-semibold ${
                            r.delta >= 0 ? 'text-[#087C46]' : 'text-red-600'
                          }`}
                        >
                          {r.delta >= 0 ? `+${r.delta}` : r.delta}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono-num font-bold">
                          {r.running} {productLedgerRows.prod?.unit}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ADD / EDIT PRODUCT */}
      {productModalOpen && (
        <>
        <BackCloses close={() => setProductModalOpen(false)} />
        <EntryScreen
          title={`${editingProduct ? 'Edit' : 'Add'} ${serviceForm ? 'Service' : 'Product'}`}
          onClose={() => setProductModalOpen(false)}
          onSave={() => productFormRef.current?.requestSubmit()}
          saving={savingProduct}
          error={formError}
        >
          <form ref={productFormRef} onSubmit={handleSaveProduct}>
            <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
            <EntrySection first>
            <EntryRow label={serviceForm ? 'Service Name *' : 'Product Name *'}>
              <input type="text" aria-label={serviceForm ? 'Service Name' : 'Product Name'} value={pName} onChange={(e) => setPName(e.target.value)} required className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Variant">
              <input type="text" aria-label="Variant" value={pVariant} onChange={(e) => setPVariant(e.target.value)} placeholder="500ml / Red / XL" className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Category">
              <select aria-label="Category" disabled={serviceForm} value={pCategory} onChange={(e) => setPCategory(e.target.value)} className={ENTRY_INPUT}>
                <option value="">General</option>
                {serviceForm && <option value={SERVICE_CATEGORY}>{SERVICE_CATEGORY}</option>}
                {categories.filter((c) => c.name !== SERVICE_CATEGORY).map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </EntryRow>
            <EntryRow label="Primary Unit">
              <input type="text" aria-label="Primary Unit" value={pUnit} onChange={(e) => setPUnit(e.target.value)} required list="hisabpro-units-list" placeholder="Pcs, Kg" className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Secondary Unit">
              <input type="text" aria-label="Secondary Unit" value={pSecondaryUnit} onChange={(e) => setPSecondaryUnit(e.target.value)} placeholder="Box / Carton" className={ENTRY_INPUT} />
            </EntryRow>
              {pSecondaryUnit.trim() && (
                <EntryRow label={`1 ${pSecondaryUnit} = ? ${pUnit || 'Pcs'}`}>
                  <NumericInput min={0} aria-label="Conversion Factor" value={pConversionFactor} onValueChange={(raw) => setPConversionFactor(raw)} placeholder="e.g., 12" className={`${ENTRY_INPUT} font-mono-num`} />
                </EntryRow>
              )}
            </EntrySection>

            <EntrySection>
            <EntryRow label="Purchase Rate">
              <NumericInput min={0} aria-label="Purchase Rate" value={pPurchaseRate} onValueChange={(raw) => setPPurchaseRate(raw)} placeholder="0" className={`${ENTRY_INPUT} font-mono-num`} />
            </EntryRow>
            <EntryRow label="Retail Sale Rate">
              <NumericInput min={0} aria-label="Retail Sale Rate" value={pSaleRate} onValueChange={(raw) => setPSaleRate(raw)} placeholder="0" className={`${ENTRY_INPUT} font-mono-num`} />
            </EntryRow>
            <EntryRow label="Wholesale Rate">
              <NumericInput min={0} aria-label="Wholesale Rate" value={pWholesaleRate} onValueChange={(raw) => setPWholesaleRate(raw)} placeholder="0" className={`${ENTRY_INPUT} font-mono-num`} />
            </EntryRow>
            <EntryRow label="Default Tax">
              <select aria-label="Default Tax" value={pTaxRateId} onChange={(e) => setPTaxRateId(e.target.value)} className={ENTRY_INPUT}>
                <option value="">None</option>
                {taxRates
                  .filter((tr) => tr.isActive)
                  .map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.name} ({tr.rate}%)
                    </option>
                  ))}
              </select>
            </EntryRow>
            </EntrySection>

            {!serviceForm && (
              <EntrySection>
            <EntryRow label="Opening Qty">
              <NumericInput min={0} aria-label="Opening Qty" value={pOpeningStock} onValueChange={(raw) => setPOpeningStock(raw)} disabled={Boolean(editingProduct)} placeholder="0" className={`${ENTRY_INPUT} font-mono-num`} />
            </EntryRow>
            <EntryRow label="Min Stock">
              <NumericInput min={0} aria-label="Min Stock" value={pMinStock} onValueChange={(raw) => setPMinStock(raw)} placeholder="0" className={`${ENTRY_INPUT} font-mono-num`} />
            </EntryRow>
            <EntryRow label="Max Stock">
              <NumericInput min={0} aria-label="Max Stock" value={pMaxStock} onValueChange={(raw) => setPMaxStock(raw)} placeholder="0" className={`${ENTRY_INPUT} font-mono-num`} />
            </EntryRow>
            <EntryRow label="Valuation">
              <select aria-label="Valuation" value={pValuationMethod} onChange={(e) => setPValuationMethod(e.target.value as 'weighted_avg' | 'fifo')} className={ENTRY_INPUT}>
                <option value="weighted_avg">Weighted Avg</option>
                <option value="fifo">FIFO</option>
              </select>
            </EntryRow>
            <EntryRow label="Warehouse">
              <input type="text" aria-label="Warehouse" list="hisabpro-warehouses-list" value={pLocation} onChange={(e) => setPLocation(e.target.value)} className={ENTRY_INPUT} />
              <datalist id="hisabpro-warehouses-list">
                {warehouses.map((w) => (
                  <option key={w.id} value={w.name} />
                ))}
              </datalist>
            </EntryRow>
              </EntrySection>
            )}

            <EntrySection>
            <EntryRow label="SKU">
              <input type="text" aria-label="SKU" value={pSku} onChange={(e) => setPSku(e.target.value)} className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Barcode">
              <div className="flex items-center gap-1.5">
                <input type="text" aria-label="Barcode" value={pBarcode} onChange={(e) => setPBarcode(e.target.value)} className={`${ENTRY_INPUT} font-mono-num`} />
                <button type="button" onClick={() => setScannerMode('product_field')} className={ENTRY_CHIP}>
                  Scan
                </button>
                <button type="button" onClick={() => setPBarcode(String(Math.floor(100000000000 + Math.random() * 899999999999)))} className={ENTRY_CHIP}>
                  Generate
                </button>
              </div>
            </EntryRow>
              {!serviceForm && (
                <>
            <EntryRow label="Batch / Lot #">
              <input type="text" aria-label="Batch / Lot #" value={pBatchNumber} onChange={(e) => setPBatchNumber(e.target.value)} placeholder="B-2026-01" className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Expiry Date">
              <DateField aria-label="Expiry Date" value={pExpiryDate} onChange={setPExpiryDate} allowEmpty className={ENTRY_INPUT} />
            </EntryRow>
            <EntryRow label="Serial Numbers">
              <input type="text" aria-label="Serial Numbers" value={pSerialsText} onChange={(e) => setPSerialsText(e.target.value)} placeholder="SN-1001, SN-1002" className={ENTRY_INPUT} />
            </EntryRow>
                </>
              )}
            </EntrySection>

            <EntrySection>
              <div className="flex items-center gap-3">
                {pImageUrl ? (
                  <img src={pImageUrl} alt="Product preview" className="w-16 h-16 rounded-lg border border-slate-300 object-cover bg-white shrink-0" />
                ) : (
                  <div className="w-16 h-16 rounded-lg border border-slate-300 bg-white flex items-center justify-center text-slate-400 shrink-0">
                    <Boxes className="w-6 h-6" />
                  </div>
                )}
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <input ref={imgInputRef} type="file" accept="image/*" onChange={handleProductImageUpload} className="hidden" />
                    <button type="button" onClick={() => imgInputRef.current?.click()} className={`${ENTRY_CHIP} flex items-center gap-1`}>
                      <Upload className="w-3.5 h-3.5" /> Upload Photo
                    </button>
                    {pImageUrl && (
                      <button type="button" onClick={() => setPImageUrl('')} className="text-xs text-red-600 font-semibold cursor-pointer">
                        Clear
                      </button>
                    )}
                  </div>
                  <input type="text" aria-label="Photo link" value={pImageUrl} onChange={(e) => setPImageUrl(e.target.value)} placeholder="Or paste image link (https://...)" className={ENTRY_INPUT} />
                </div>
              </div>
            </EntrySection>
            <datalist id="hisabpro-units-list">
              {units.map(([unit]) => (
                <option key={unit} value={unit} />
              ))}
            </datalist>
          </form>
        </EntryScreen>
        </>
      )}

      {/* STOCK IN / OUT / ADJUSTMENT / TRANSFER / DAMAGED / COUNT */}
      {moveModalType && (
        <>
        <BackCloses close={() => setMoveModalType(null)} />
        <EntryScreen
          title={
            moveModalType === 'damaged'
              ? 'Damaged / Spoiled Stock Write-Off'
              : moveModalType === 'count'
                ? 'Physical Stock Count Audit'
                : `Stock ${moveModalType.charAt(0).toUpperCase()}${moveModalType.slice(1)}`
          }
          onClose={() => setMoveModalType(null)}
          onSave={() => moveFormRef.current?.requestSubmit()}
          saving={savingMove}
          error={moveError}
        >
          <form ref={moveFormRef} onSubmit={handleSaveMovement}>
            <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
            {moveAgain && (
              <p role="status" className="mb-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2.5 leading-relaxed">
                {`Editing #${moveAgain}: nothing changes until you press Save, and then this entry is replaced by the corrected one. Closing this form leaves the old entry as it is.`}
              </p>
            )}
            <EntrySection first>
              {moveModalType === 'in' && (
                <p className="text-xs text-slate-600 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 leading-relaxed">
                  Use this for stock that is simply added. It is valued at the rate below and recorded under Owner's
                  Capital, so it does not count as profit. To record goods you bought, make a Purchase voucher instead.
                </p>
              )}
              <EntryRow label="Product">
                <select
                  aria-label="Product"
                  value={moveProductId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setMoveProductId(nextId);
                    const found = products.find((p) => p.id === nextId);
                    if (found) {
                      setMovePhysicalCount(String(found.currentStock));
                      setMoveRate(String(found.purchaseRate));
                      setMoveFromLoc(found.location || 'Main Warehouse');
                      setMoveBatch(found.batchNumber || '');
                      setMoveExpiry(found.expiryDate || '');
                    }
                  }}
                  className={ENTRY_INPUT}
                >
                  {stockProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Stock: {p.currentStock} {p.unit})
                    </option>
                  ))}
                </select>
              </EntryRow>
              <EntryRow label="Date">
                <DateField aria-label="Date" value={moveDate} onChange={setMoveDate} className={ENTRY_INPUT} />
              </EntryRow>
            </EntrySection>

            <EntrySection>
              {moveModalType === 'count' && selectedMoveProduct && (
                <div className="bg-teal-50 border border-teal-200 rounded-lg p-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span>
                    System Stock in {moveFromLoc}: <strong>{countSystemStock}</strong> {selectedMoveProduct.unit}
                  </span>
                  <span>
                    Variance:{' '}
                    <strong className="font-mono-num">
                      {round2((Number(movePhysicalCount) || 0) - countSystemStock) >= 0
                        ? `+${round2((Number(movePhysicalCount) || 0) - countSystemStock)}`
                        : round2((Number(movePhysicalCount) || 0) - countSystemStock)}
                    </strong>
                  </span>
                </div>
              )}
              <EntryRow label={moveModalType === 'count' ? 'Counted Qty' : moveModalType === 'adjustment' ? 'Qty (+/-)' : 'Quantity'}>
                <NumericInput
                  required
                  aria-label="Quantity"
                  allowNegative={moveModalType === 'adjustment'}
                  min={moveModalType === 'adjustment' ? undefined : 0}
                  preserveZero={moveModalType === 'count'}
                  value={moveModalType === 'count' ? movePhysicalCount : moveQty}
                  onValueChange={(raw) => (moveModalType === 'count' ? setMovePhysicalCount(raw) : setMoveQty(raw))}
                  placeholder="0"
                  className={`${ENTRY_INPUT} font-mono-num`}
                />
              </EntryRow>
              <EntryRow label="Rate">
                <NumericInput min={0} aria-label="Rate" value={moveRate} onValueChange={(raw) => setMoveRate(raw)} placeholder="0.00" className={`${ENTRY_INPUT} font-mono-num`} />
              </EntryRow>
              {warehouseNames.length > 1 && (
                <EntryRow label={moveModalType === 'transfer' ? 'From Warehouse' : 'Warehouse'}>
                  <select
                    value={moveFromLoc}
                    onChange={(e) => setMoveFromLoc(e.target.value)}
                    aria-label={moveModalType === 'transfer' ? 'From Warehouse' : 'Warehouse'}
                    className={ENTRY_INPUT}
                  >
                    {warehouseNames.map((n) => (
                      <option key={n} value={n}>
                        {n} ({moveSplit.get(n) || 0})
                      </option>
                    ))}
                  </select>
                </EntryRow>
              )}
              {warehouseNames.length > 1 && moveModalType === 'transfer' && (
                <EntryRow label="To Warehouse">
                  <select value={moveToLoc} onChange={(e) => setMoveToLoc(e.target.value)} aria-label="To Warehouse" className={ENTRY_INPUT}>
                    <option value="">-- Select --</option>
                    {warehouseNames
                      .filter((n) => n !== moveFromLoc)
                      .map((n) => (
                        <option key={n} value={n}>
                          {n} ({moveSplit.get(n) || 0})
                        </option>
                      ))}
                  </select>
                </EntryRow>
              )}
              {moveModalType === 'transfer' && warehouseNames.length < 2 && (
                <p className="text-xs text-amber-700">Add a second warehouse first (Warehouse Stock tab).</p>
              )}
            </EntrySection>

            <EntrySection>
              <EntryRow label="Batch #">
                <input type="text" aria-label="Batch number" value={moveBatch} onChange={(e) => setMoveBatch(e.target.value)} className={ENTRY_INPUT} />
              </EntryRow>
              <EntryRow label="Expiry">
                <DateField aria-label="Expiry" value={moveExpiry} onChange={setMoveExpiry} allowEmpty className={ENTRY_INPUT} />
              </EntryRow>
              <EntryRow label="Serial #">
                <input type="text" aria-label="Serial number" value={moveSerial} onChange={(e) => setMoveSerial(e.target.value)} className={ENTRY_INPUT} />
              </EntryRow>
              <EntryRow label="Notes">
                <input type="text" aria-label="Notes" value={moveNotes} onChange={(e) => setMoveNotes(e.target.value)} className={ENTRY_INPUT} />
              </EntryRow>
            </EntrySection>
          </form>
        </EntryScreen>
        </>
      )}

      {openId && products.some((p) => p.id === openId) && (
        <ProductScreen
          key={openId}
          product={products.find((p) => p.id === openId)!}
          notice={bannerNotice}
          onClose={() => {
            setOpenId('');
            setBannerNotice(null);
          }}
          onEdit={() => openEditProduct(products.find((p) => p.id === openId)!)}
          onEditEntry={(entry, voucher) => {
            const target = products.find((p) => p.id === openId);
            if (target && (entry.movementType === 'in' || entry.movementType === 'out' || entry.movementType === 'damaged' || entry.movementType === 'adjustment')) {
              openStockMove(entry.movementType, target, entry);
              setMoveReplacing({ movement: entry, voucher });
            }
          }}
          onEditManufacturing={(voucher) => setEditingManufacturing(voucher)}
          onDelete={() =>
            activeBusinessId && void confirmAndDelete(() => deleteProduct(activeBusinessId, openId))
          }
          onStockOperation={(operation) => openStockMove(operation, products.find((p) => p.id === openId))}
        />
      )}

      {editingManufacturing && (
        <Suspense fallback={null}>
          <ManufacturingJournal
            replaces={editingManufacturing}
            onClose={(saved) => {
              setEditingManufacturing(null);
              if (saved) setBannerNotice(`Manufacturing journal #${saved} corrected. Stock and cost updated.`);
            }}
          />
        </Suspense>
      )}

      {scannerMode && (
        <BarcodeScannerModal
          title={scannerMode === 'product_field' ? 'Scan Product Barcode' : 'Scan Barcode to Find Product'}
          onDetected={handleBarcodeDetected}
          onClose={() => setScannerMode(null)}
        />
      )}
    </div>
  );
};
