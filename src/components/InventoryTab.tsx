import React, { useMemo, useRef, useState } from 'react';
import { confirmAndDelete } from '../lib/confirmDelete';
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
import { computeWarehouseStock, defaultWarehouseName, isService, SERVICE_CATEGORY } from '../lib/accountingEngine';
import { productLedger } from '../lib/productActivity';
import { useBook, useFormatDate } from '../context/BookContext';
import { computeInventoryValuation, formatCurrency, formatNumber } from '../lib/accountingEngine';
import { compressProductThumbDataUrl } from '../lib/brandingStorage';
import { getFriendlyErrorMessage } from '../lib/errorUtils';
import {
  createProductCategory,
  deleteProduct,
  deleteProductCategory,
  recordStockMovement,
  saveProduct,
} from '../services/firestoreService';
import { Product, round2, todayISO } from '../types/accounting';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { NumericInput } from './NumericInput';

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
    setActiveTab,
    t,
  } = useBook();
  const stockProducts = useMemo(() => products.filter((p) => !isService(p)), [products]);
  const services = useMemo(() => products.filter(isService), [products]);
  const [openId, setOpenId] = useState('');
  const [unitFilter, setUnitFilter] = useState('');
  const [serviceForm, setServiceForm] = useState(false);
  const [moveError, setMoveError] = useState('');
  const [subTab, setSubTab] = useState<InvSubTab>('products');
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

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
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
  }, [stockProducts, unitFilter, catFilter, statusFilter, search]);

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
        valuationViewMethod === 'product_default' ? undefined : valuationViewMethod
      ),
    [stockProducts, stockMovements, valuationViewMethod]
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

  const openStockMove = (
    type: 'in' | 'out' | 'adjustment' | 'transfer' | 'damaged' | 'count',
    prod?: Product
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
    setSavingMove(true);
    setMoveError('');
    try {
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
    await createProductCategory(activeBusinessId, newCatName.trim());
    setNewCatName('');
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

      <div className="bg-[#087C46] text-white rounded-md overflow-hidden">
        <div className="h-14 px-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="min-h-[36px] ps-2 pe-3 rounded-full bg-white/15 hover:bg-white/25 text-sm font-semibold flex items-center cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5 rtl:rotate-180" /> Back
          </button>
          <h2 className="flex-1 text-center text-base font-bold">Inventory</h2>
          {can('manageInventory') && (subTab === 'products' || subTab === 'services') ? (
            <button
              type="button"
              aria-label={subTab === 'services' ? 'Add Service' : 'Add Product'}
              onClick={() =>
                openAddProduct(
                  subTab === 'products' && /^\d{4,}$/.test(search.trim()) ? search.trim() : '',
                  subTab === 'services'
                )
              }
              className="w-10 h-10 rounded-full bg-white/20 hover:bg-white/30 flex items-center justify-center cursor-pointer"
            >
              <Plus className="w-6 h-6" />
            </button>
          ) : (
            <span className="w-10" />
          )}
        </div>
        <div role="tablist" className="bg-slate-100 p-1 flex gap-1">
          {(
            [
              ['products', 'Inventory Item'],
              ['units', 'Units Of Measure'],
              ['services', 'Service'],
              ['warehouses', 'Warehouse'],
              ['more', 'More'],
            ] as const
          ).map(([key, label]) => {
            const inMore = MORE_TABS.some(([k]) => k === subTab);
            const selected = key === 'more' ? inMore : subTab === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setSubTab(key === 'more' ? (inMore ? subTab : 'categories') : key)}
                className={`flex-1 min-w-0 min-h-[40px] px-1 rounded-full text-[11px] sm:text-xs leading-tight font-bold cursor-pointer ${
                  selected ? 'bg-white text-slate-900 shadow' : 'text-slate-700'
                }`}
              >
                {label}
                {key === 'more' && stockAlerts.totalAlerts > 0 ? ` (${stockAlerts.totalAlerts})` : ''}
              </button>
            );
          })}
        </div>
      </div>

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
                className="w-full ps-9 pe-3 min-h-[40px] text-sm border border-slate-300 rounded-full bg-white"
              />
            </div>
            <button
              type="button"
              onClick={() => setScannerMode('search')}
              aria-label="Scan Barcode"
              title="Scan Barcode"
              className="w-10 h-10 border border-slate-300 bg-white rounded-full flex items-center justify-center cursor-pointer"
            >
              <Camera className="w-4 h-4 text-[#087C46]" />
            </button>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StockStatusFilter)}
              aria-label="Stock filter"
              className="min-h-[40px] border border-slate-300 rounded px-2 text-xs bg-white"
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
                className="min-h-[40px] border border-slate-300 rounded px-2 text-xs bg-white"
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

          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-4 py-3 flex justify-between bg-emerald-100 border-b border-emerald-300 text-sm text-[#087C46]">
              <span>Name</span>
              <span>Units Left</span>
            </div>
            {filteredProducts.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                {stockProducts.length === 0 ? 'No items yet. Press + to add one.' : 'No items match.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-200">
                {filteredProducts.map((p) => {
                  const low = p.minStock > 0 && p.currentStock <= p.minStock;
                  const expDays = daysUntilExpiry(p.expiryDate);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-item={p.name}
                      onClick={() => setOpenId(p.id)}
                      className="w-full min-h-[60px] px-4 py-2 flex items-center gap-3 text-start hover:bg-slate-50 cursor-pointer"
                    >
                      {p.imageUrl && (
                        <img src={p.imageUrl} alt="" className="w-10 h-10 rounded border border-slate-200 object-cover shrink-0" />
                      )}
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-semibold text-slate-900 truncate">
                          {p.name}
                          {p.variant ? ` · ${p.variant}` : ''}
                        </span>
                        {low && <span className="block text-[11px] font-semibold text-orange-600">Low stock</span>}
                        {expDays !== null && expDays <= 30 && (
                          <span className="block text-[11px] font-semibold text-red-600">
                            {expDays < 0 ? 'Expired' : `Expires in ${expDays} days`}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-end text-sm font-bold font-mono-num text-[#087C46]">
                        {formatNumber(p.currentStock)} {p.unit}
                      </span>
                      <ChevronRight className="w-5 h-5 text-slate-400 shrink-0 rtl:rotate-180" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* UNITS OF MEASURE */}
      {subTab === 'units' && (
        <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-4 py-3 flex justify-between bg-emerald-100 border-b border-emerald-300 text-sm text-[#087C46]">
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
        <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-4 py-3 flex justify-between bg-emerald-100 border-b border-emerald-300 text-sm text-[#087C46]">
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
        <div className="bg-white border border-slate-200 rounded-md p-4 space-y-4">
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
          <div className="bg-white border border-slate-200 rounded-md p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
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

          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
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
                          {m.notes}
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
            <div className="bg-white border border-slate-200 rounded-md p-8 text-center text-sm text-slate-500">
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
                  <div key={grp.title} className="bg-white border border-slate-200 rounded-md overflow-hidden">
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
          <div className="bg-white border border-slate-200 rounded-md p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-700">Valuation Method Comparison:</span>
            <div className="flex gap-1">
              {(
                [
                  ['product_default', 'Product Default'],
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
            <div className="bg-white border border-slate-200 rounded-md p-3">
              <div className="text-xs text-slate-500">Selected Valuation Cost</div>
              <div className="text-base font-bold font-mono-num text-slate-900 mt-1">
                {formatCurrency(valuationData.totalSelectedValue, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-md p-3">
              <div className="text-xs text-slate-500">Weighted Avg Cost Value</div>
              <div className="text-base font-bold font-mono-num text-[#087C46] mt-1">
                {formatCurrency(valuationData.totalWeightedValue, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-md p-3">
              <div className="text-xs text-slate-500">FIFO Cost Value</div>
              <div className="text-base font-bold font-mono-num text-blue-700 mt-1">
                {formatCurrency(valuationData.totalFifoValue, currency)}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-md p-3">
              <div className="text-xs text-slate-500">Potential Sale Value</div>
              <div className="text-base font-bold font-mono-num text-emerald-700 mt-1">
                {formatCurrency(retailTotal, currency)}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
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
        <div className="bg-white border border-slate-200 rounded-md p-3 space-y-3">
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
                          {[r.voucherNumber, r.batchNumber ? `B:${r.batchNumber}` : '', r.notes]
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

      {/* ADD / EDIT PRODUCT MODAL */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-md w-full max-w-lg overflow-hidden shadow-xl">
            <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {editingProduct ? 'Edit' : 'Add'} {serviceForm ? 'Service' : 'Product'}
              </h3>
              <button onClick={() => setProductModalOpen(false)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProduct} className="p-4 space-y-3 text-sm max-h-[84vh] overflow-y-auto">
              {formError && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-2 rounded">
                  {formError}
                </div>
              )}

              {/* Image URL / Thumbnail Upload */}
              <div className="flex items-center gap-3 bg-slate-50 border border-slate-200 rounded p-2.5">
                {pImageUrl ? (
                  <img
                    src={pImageUrl}
                    alt="Product preview"
                    className="w-12 h-12 rounded border border-slate-300 object-cover bg-white shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded border border-slate-300 bg-white flex items-center justify-center text-slate-400 shrink-0">
                    <Boxes className="w-5 h-5" />
                  </div>
                )}
                <div className="flex-1 space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <input
                      ref={imgInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleProductImageUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => imgInputRef.current?.click()}
                      className="px-2.5 py-1 bg-white border border-slate-300 rounded text-xs font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#087C46]" /> Upload Photo
                    </button>
                    {pImageUrl && (
                      <button
                        type="button"
                        onClick={() => setPImageUrl('')}
                        className="text-xs text-red-600 font-semibold cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={pImageUrl}
                    onChange={(e) => setPImageUrl(e.target.value)}
                    placeholder="Or paste product image URL (https://...)"
                    className="w-full border border-slate-300 rounded px-2 py-1 text-[11px] bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {serviceForm ? 'Service Name *' : 'Product Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    className="w-full border border-slate-300 rounded px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Variant
                  </label>
                  <input
                    type="text"
                    value={pVariant}
                    onChange={(e) => setPVariant(e.target.value)}
                    placeholder="500ml / Red / XL"
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">SKU</label>
                  <input
                    type="text"
                    value={pSku}
                    onChange={(e) => setPSku(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700">Barcode</label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setScannerMode('product_field')}
                        className="text-[11px] font-semibold text-blue-700 cursor-pointer"
                      >
                        Scan
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPBarcode(String(Math.floor(100000000000 + Math.random() * 899999999999)))
                        }
                        className="text-[11px] font-semibold text-[#087C46] cursor-pointer"
                      >
                        Generate
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={pBarcode}
                    onChange={(e) => setPBarcode(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                  <select
                    disabled={serviceForm}
                    value={pCategory}
                    onChange={(e) => setPCategory(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                  >
                    <option value="">General</option>
                    {serviceForm && <option value={SERVICE_CATEGORY}>{SERVICE_CATEGORY}</option>}
                    {categories.filter((c) => c.name !== SERVICE_CATEGORY).map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Primary Unit</label>
                  <input
                    type="text"
                    required
                    list="hisabpro-units-list"
                    value={pUnit}
                    onChange={(e) => setPUnit(e.target.value)}
                    placeholder="Pcs, Kg"
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Secondary Unit
                  </label>
                  <input
                    type="text"
                    value={pSecondaryUnit}
                    onChange={(e) => setPSecondaryUnit(e.target.value)}
                    placeholder="Box / Carton"
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
                  />
                </div>
              </div>

              {pSecondaryUnit.trim() && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Conversion Factor (1 {pSecondaryUnit} = ? {pUnit || 'Pcs'})
                  </label>
                  <NumericInput
                    min={0}
                    value={pConversionFactor}
                    onValueChange={(raw) => setPConversionFactor(raw)}
                    placeholder="e.g., 12"
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm font-mono-num"
                  />
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Purchase Rate
                  </label>
                  <NumericInput
                    min={0}
                    value={pPurchaseRate}
                    onValueChange={(raw) => setPPurchaseRate(raw)}
                    placeholder="0.00"
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Retail Sale Rate
                  </label>
                  <NumericInput
                    min={0}
                    value={pSaleRate}
                    onValueChange={(raw) => setPSaleRate(raw)}
                    placeholder="0.00"
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Wholesale Rate
                  </label>
                  <NumericInput
                    min={0}
                    value={pWholesaleRate}
                    onValueChange={(raw) => setPWholesaleRate(raw)}
                    placeholder="0.00"
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm font-mono-num"
                  />
                </div>
              </div>

              {!serviceForm && (
              <>
              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Opening Qty
                  </label>
                  <NumericInput
                    min={0}
                    disabled={Boolean(editingProduct)}
                    value={pOpeningStock}
                    onValueChange={(raw) => setPOpeningStock(raw)}
                    placeholder="0"
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Min Stock
                  </label>
                  <NumericInput
                    min={0}
                    value={pMinStock}
                    onValueChange={(raw) => setPMinStock(raw)}
                    placeholder="0"
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Max Stock
                  </label>
                  <NumericInput
                    min={0}
                    value={pMaxStock}
                    onValueChange={(raw) => setPMaxStock(raw)}
                    placeholder="0"
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Valuation
                  </label>
                  <select
                    value={pValuationMethod}
                    onChange={(e) => setPValuationMethod(e.target.value as 'weighted_avg' | 'fifo')}
                    className="w-full border border-slate-300 rounded px-1.5 py-1.5 text-xs bg-white"
                  >
                    <option value="weighted_avg">Weighted Avg</option>
                    <option value="fifo">FIFO</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Batch / Lot #</label>
                  <input
                    type="text"
                    value={pBatchNumber}
                    onChange={(e) => setPBatchNumber(e.target.value)}
                    placeholder="B-2026-01"
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Expiry Date</label>
                  <input
                    type="date"
                    value={pExpiryDate}
                    onChange={(e) => setPExpiryDate(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Default Tax
                  </label>
                  <select
                    value={pTaxRateId}
                    onChange={(e) => setPTaxRateId(e.target.value)}
                    className="w-full border border-slate-300 rounded px-1.5 py-1.5 text-xs bg-white"
                  >
                    <option value="">None</option>
                    {taxRates
                      .filter((tr) => tr.isActive)
                      .map((tr) => (
                        <option key={tr.id} value={tr.id}>
                          {tr.name} ({tr.rate}%)
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Serial Numbers (comma separated)
                </label>
                <input
                  type="text"
                  value={pSerialsText}
                  onChange={(e) => setPSerialsText(e.target.value)}
                  placeholder="SN-1001, SN-1002"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs font-mono-num"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Warehouse / Location
                </label>
                <input
                  type="text"
                  list="hisabpro-warehouses-list"
                  value={pLocation}
                  onChange={(e) => setPLocation(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
                />
                <datalist id="hisabpro-warehouses-list">
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.name} />
                  ))}
                </datalist>
              </div>
              </>
              )}
              {serviceForm && (
                <label className="block text-xs font-semibold text-slate-700">
                  Default Tax
                  <select
                    value={pTaxRateId}
                    onChange={(e) => setPTaxRateId(e.target.value)}
                    className="mt-1 w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white font-normal"
                  >
                    <option value="">None</option>
                    {taxRates
                      .filter((tr) => tr.isActive)
                      .map((tr) => (
                        <option key={tr.id} value={tr.id}>
                          {tr.name} ({tr.rate}%)
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <datalist id="hisabpro-units-list">
                {units.map(([unit]) => (
                  <option key={unit} value={unit} />
                ))}
              </datalist>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 rounded text-xs font-semibold cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingProduct}
                  className="px-4 py-2 bg-[#087C46] text-white rounded text-xs font-semibold cursor-pointer"
                >
                  {savingProduct ? 'Saving...' : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* STOCK MOVEMENT / AUDIT / DAMAGED MODAL */}
      {moveModalType && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-md w-full max-w-md overflow-hidden shadow-xl">
            <div className="bg-[#087C46] text-white px-4 py-3 flex items-center justify-between">
              <h3 className="text-sm font-bold uppercase">
                {moveModalType === 'damaged'
                  ? 'Damaged / Spoiled Stock Write-Off'
                  : moveModalType === 'count'
                    ? 'Physical Stock Count Audit'
                    : `Stock ${moveModalType}`}
              </h3>
              <button onClick={() => setMoveModalType(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveMovement} className="p-4 space-y-3 text-sm max-h-[84vh] overflow-y-auto">
              {moveError && (
                <div role="alert" className="bg-red-50 border border-red-200 text-red-700 text-xs p-2 rounded">
                  {moveError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Product</label>
                <select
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
                  className="w-full border border-slate-300 rounded px-2.5 py-2 text-sm bg-white"
                >
                  {stockProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Stock: {p.currentStock} {p.unit})
                    </option>
                  ))}
                </select>
              </div>

              {moveModalType === 'count' && selectedMoveProduct && (
                <div className="bg-teal-50 border border-teal-200 rounded p-2.5 text-xs flex items-center justify-between">
                  <span>
                    System Stock in {moveFromLoc}: <strong>{countSystemStock}</strong>{' '}
                    {selectedMoveProduct.unit}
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

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {moveModalType === 'count'
                      ? 'Counted Qty'
                      : moveModalType === 'adjustment'
                        ? 'Qty (+/-)'
                        : 'Quantity'}
                  </label>
                  <NumericInput
                    required
                    allowNegative={moveModalType === 'adjustment'}
                    min={moveModalType === 'adjustment' ? undefined : 0}
                    preserveZero={moveModalType === 'count'}
                    value={moveModalType === 'count' ? movePhysicalCount : moveQty}
                    onValueChange={(raw) =>
                      moveModalType === 'count'
                        ? setMovePhysicalCount(raw)
                        : setMoveQty(raw)
                    }
                    placeholder="0"
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Rate</label>
                  <NumericInput
                    min={0}
                    value={moveRate}
                    onValueChange={(raw) => setMoveRate(raw)}
                    placeholder="0.00"
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    value={moveDate}
                    onChange={(e) => setMoveDate(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                  />
                </div>
              </div>
              {warehouseNames.length > 1 && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {moveModalType === 'transfer' ? 'From Warehouse' : 'Warehouse'}
                    </label>
                    <select
                      value={moveFromLoc}
                      onChange={(e) => setMoveFromLoc(e.target.value)}
                      aria-label={moveModalType === 'transfer' ? 'From Warehouse' : 'Warehouse'}
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm bg-white"
                    >
                      {warehouseNames.map((n) => (
                        <option key={n} value={n}>
                          {n} ({moveSplit.get(n) || 0})
                        </option>
                      ))}
                    </select>
                  </div>
                  {moveModalType === 'transfer' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">To Warehouse</label>
                      <select
                        value={moveToLoc}
                        onChange={(e) => setMoveToLoc(e.target.value)}
                        aria-label="To Warehouse"
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm bg-white"
                      >
                        <option value="">-- Select --</option>
                        {warehouseNames
                          .filter((n) => n !== moveFromLoc)
                          .map((n) => (
                            <option key={n} value={n}>
                              {n} ({moveSplit.get(n) || 0})
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
              {moveModalType === 'transfer' && warehouseNames.length < 2 && (
                <p className="text-xs text-amber-700">Add a second warehouse first (Warehouse Stock tab).</p>
              )}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Batch #</label>
                  <input
                    type="text"
                    value={moveBatch}
                    onChange={(e) => setMoveBatch(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Expiry</label>
                  <input
                    type="date"
                    value={moveExpiry}
                    onChange={(e) => setMoveExpiry(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Serial #</label>
                  <input
                    type="text"
                    value={moveSerial}
                    onChange={(e) => setMoveSerial(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  value={moveNotes}
                  onChange={(e) => setMoveNotes(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMoveModalType(null)}
                  className="px-4 py-2 border border-slate-300 rounded text-xs font-semibold cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingMove}
                  className="px-4 py-2 bg-[#087C46] text-white rounded text-xs font-semibold cursor-pointer"
                >
                  {savingMove ? 'Saving...' : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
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
          onDelete={() =>
            activeBusinessId && void confirmAndDelete(() => deleteProduct(activeBusinessId, openId))
          }
          onStockOperation={(operation) => openStockMove(operation, products.find((p) => p.id === openId))}
        />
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
