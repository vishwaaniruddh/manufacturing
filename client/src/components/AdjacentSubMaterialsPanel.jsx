// client/src/components/AdjacentSubMaterialsPanel.jsx
import React from 'react';
import { Layers, CheckCircle2, AlertTriangle, Eye, EyeOff, RotateCcw } from 'lucide-react';

function roundTo(val, decimals = 4) {
  const factor = Math.pow(10, decimals);
  return Math.round((Number(val || 0) + Number.EPSILON) * factor) / factor;
}

/**
 * Build normalized editable sub-materials array for a line item from saved overrides or product BOM defaults.
 */
export function buildItemSubMaterials(product, orderQty = 1, sourceSubs = null, products = []) {
  const qtyNum = Math.max(0, Number(orderQty || 0));
  const rawList =
    Array.isArray(sourceSubs) && sourceSubs.length > 0
      ? sourceSubs
      : product?.sub_assemblies || [];

  return rawList.map((s) => {
    const subId = Number(s.sub_product_id);
    const catalogProd = products.find((p) => Number(p.id) === subId);
    const bomEntry = (product?.sub_assemblies || []).find((b) => Number(b.sub_product_id) === subId);
    const perUnit = Number(s.quantity_per_unit ?? s.quantity_required ?? 0);
    const hasExplicitTotal =
      s.total_required !== undefined && s.total_required !== null && s.total_required !== '';
    const totalReq = hasExplicitTotal ? Number(s.total_required) : roundTo(perUnit * qtyNum, 4);
    const unitPrice = Number(s.unit_price ?? s.unit_cost ?? catalogProd?.unit_price ?? 0);
    const liveStock = Number(
      catalogProd?.current_stock ?? bomEntry?.current_stock ?? s.current_stock ?? 0
    );

    return {
      sub_product_id: subId,
      sub_product_sku: s.sub_product_sku || catalogProd?.sku || '',
      sub_product_name: s.sub_product_name || catalogProd?.name || '',
      uom: s.uom || catalogProd?.uom || 'Units',
      quantity_per_unit: perUnit,
      total_required: totalReq,
      unit_price: unitPrice,
      current_stock: liveStock,
      notes: s.notes || ''
    };
  });
}

/**
 * Rescale line-item sub-materials when the parent End Product order quantity changes.
 */
export function rescaleItemSubMaterials(subMaterials = [], nextOrderQty = 0) {
  const qtyNum = Math.max(0, Number(nextOrderQty || 0));
  return (subMaterials || []).map((s) => {
    const perUnit = Number(s.quantity_per_unit ?? s.quantity_required ?? 0);
    return {
      ...s,
      total_required: roundTo(perUnit * qtyNum, 4)
    };
  });
}

/**
 * Aggregate sub-materials and optional legacy raw materials across a list of line items.
 * Works identically for Quotations, Sales Purchase Orders, and BOM Check views.
 */
export function computeSubMaterialSummary(items = [], products = [], stockOverrides = {}) {
  const subMap = new Map();
  const rawMap = new Map();
  let selectedEndProductCount = 0;

  (items || []).forEach((it) => {
    const prod = products.find((p) => String(p.id) === String(it.product_id));
    const orderQty = Math.max(0, Number(it.quantity ?? it.ordered_qty ?? 0));
    if (!prod || orderQty <= 0) return;

    selectedEndProductCount++;

    const subs =
      Array.isArray(it.sub_materials) && it.sub_materials.length > 0
        ? it.sub_materials
        : prod.sub_assemblies || [];

    subs.forEach((s) => {
      const subId = Number(s.sub_product_id);
      const catalogSub = products.find((p) => Number(p.id) === subId);
      const perUnit = Number(s.quantity_per_unit ?? s.quantity_required ?? 0);
      const hasExplicitTotal =
        Array.isArray(it.sub_materials) &&
        it.sub_materials.length > 0 &&
        s.total_required !== undefined &&
        s.total_required !== null &&
        s.total_required !== '';
      const totalNeeded = hasExplicitTotal ? Math.max(0, Number(s.total_required || 0)) : perUnit * orderQty;
      const unitPrice = Math.max(0, Number(s.unit_price ?? s.unit_cost ?? catalogSub?.unit_price ?? 0));
      const baseStock = Number(catalogSub?.current_stock ?? s.current_stock ?? 0);
      const currentStock =
        stockOverrides && Object.prototype.hasOwnProperty.call(stockOverrides, subId)
          ? Math.max(0, Number(stockOverrides[subId] || 0))
          : baseStock;

      if (!subMap.has(subId)) {
        subMap.set(subId, {
          sub_product_id: subId,
          sku: s.sub_product_sku || catalogSub?.sku || '',
          name: s.sub_product_name || catalogSub?.name || '',
          uom: s.uom || catalogSub?.uom || 'Units',
          unit_price: unitPrice,
          current_stock: currentStock,
          total_required: 0,
          total_price: 0
        });
      }
      const entry = subMap.get(subId);
      entry.total_required += totalNeeded;
      entry.total_price += totalNeeded * unitPrice;
      entry.current_stock = currentStock;
    });

    (prod.bom || []).forEach((b) => {
      const rmId = Number(b.raw_material_id);
      const perUnit = Number(b.quantity_required || 0);
      const totalNeeded = perUnit * orderQty;
      const unitCost = Number(b.unit_cost || 0);
      const currentStock = Number(b.current_stock || 0);
      if (!rawMap.has(rmId)) {
        rawMap.set(rmId, {
          raw_material_id: rmId,
          sku: b.raw_material_sku,
          name: b.raw_material_name,
          uom: b.uom || 'Units',
          unit_cost: unitCost,
          current_stock: currentStock,
          total_required: 0
        });
      }
      rawMap.get(rmId).total_required += totalNeeded;
    });
  });

  const rows = Array.from(subMap.values()).map((r) => {
    const shortfall = Math.max(0, r.total_required - r.current_stock);
    const effectiveUnitPrice = r.total_required > 0 ? r.total_price / r.total_required : r.unit_price;
    return {
      ...r,
      shortfall,
      is_available: r.current_stock >= r.total_required,
      shortfall_cost: shortfall * effectiveUnitPrice
    };
  });

  const rawRows = Array.from(rawMap.values()).map((r) => {
    const shortfall = Math.max(0, r.total_required - r.current_stock);
    return {
      ...r,
      shortfall,
      is_available: r.current_stock >= r.total_required,
      total_price: r.total_required * r.unit_cost,
      shortfall_cost: shortfall * r.unit_cost
    };
  });

  const totalSubValue = rows.reduce((sum, r) => sum + r.total_price, 0);
  const totalShortfallCost = rows.reduce((sum, r) => sum + r.shortfall_cost, 0);
  const shortageCount = rows.filter((r) => r.shortfall > 0).length;

  return {
    rows,
    rawRows,
    selectedEndProductCount,
    totalSubValue,
    totalShortfallCost,
    shortageCount
  };
}

/**
 * Toolbar button to globally toggle Sub-Materials visibility.
 */
export function SubMaterialsToggleButton({ show, onToggle, count = 0 }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={show}
      title={show ? 'Hide required sub-materials breakdown' : 'Show required sub-materials breakdown'}
      className={`h-8 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 shadow-xs border transition-colors ${
        show
          ? 'bg-indigo-50 border-indigo-200 text-indigo-800 hover:bg-indigo-100'
          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
      }`}
    >
      {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      <span>{show ? 'Hide Sub-Materials' : 'Show Sub-Materials'}</span>
      {!show && count > 0 && (
        <span className="px-1.5 py-0.2 rounded-full text-[10px] font-semibold bg-indigo-100 text-indigo-800">
          {count}
        </span>
      )}
    </button>
  );
}

/**
 * Renders numbered (1), 2), 3)...) required sub-materials directly adjacent to an End Product.
 * Supports optional inline editing of Qty, Stock, and Unit ₹, plus per-row hide/show toggle.
 */
export default function AdjacentSubMaterialsPanel({
  product,
  products = [],
  orderQty = 0,
  subMaterials = null,
  stockOverrides = {},
  editable = false,
  onUpdateSubMaterial = null,
  onUpdateStock = null,
  onResetToBom = null,
  isCollapsed = false,
  onToggleRow = null,
  emptySelectionText = 'Select an End Product on the left to view its required sub-materials, stock, and pricing.'
}) {
  if (!product) {
    return (
      <div className="h-full min-h-[72px] rounded-md border border-dashed border-slate-200 bg-slate-50/60 flex items-center justify-center px-3 py-3 text-[11px] text-slate-400 text-center">
        {emptySelectionText}
      </div>
    );
  }

  const effectiveSubs =
    Array.isArray(subMaterials) && subMaterials.length > 0
      ? subMaterials
      : product.sub_assemblies || [];

  if (effectiveSubs.length === 0) {
    return (
      <div className="h-full min-h-[72px] rounded-md border border-amber-200 bg-amber-50/60 flex items-center gap-2 px-3 py-2.5 text-[11px] text-amber-800">
        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
        <span>
          No sub-materials configured for <strong>{product.name}</strong> yet. Add them under{' '}
          <strong>Inventory &rarr; Products &amp; BOM</strong>.
        </span>
      </div>
    );
  }

  const qtyNum = Math.max(0, Number(orderQty || 0));
  const useCustomArray = Array.isArray(subMaterials) && subMaterials.length > 0;

  const computedSubs = effectiveSubs.map((sub) => {
    const subId = Number(sub.sub_product_id);
    const catalogSub = products.find((p) => Number(p.id) === subId);
    const bomDefault = (product.sub_assemblies || []).find((b) => Number(b.sub_product_id) === subId);
    const perUnitRaw = sub.quantity_per_unit ?? sub.quantity_required ?? 0;
    const perUnit = Number(perUnitRaw || 0);
    const hasExplicitTotal =
      useCustomArray &&
      sub.total_required !== undefined &&
      sub.total_required !== null;
    const rawTotalInput = hasExplicitTotal ? sub.total_required : roundTo(perUnit * qtyNum, 4);
    const totalNeeded = Math.max(0, Number(rawTotalInput || 0));

    const baseStock = catalogSub?.current_stock ?? bomDefault?.current_stock ?? sub.current_stock ?? 0;
    const hasStockOverride =
      stockOverrides && Object.prototype.hasOwnProperty.call(stockOverrides, subId);
    const rawStockInput = hasStockOverride ? stockOverrides[subId] : baseStock;
    const inStock = Math.max(0, Number(rawStockInput || 0));

    const rawPriceInput = sub.unit_price ?? sub.unit_cost ?? catalogSub?.unit_price ?? 0;
    const unitPrice = Math.max(0, Number(rawPriceInput || 0));

    const shortfall = Math.max(0, totalNeeded - inStock);
    const totalPrice = totalNeeded * unitPrice;

    const isQtyChanged =
      bomDefault && Math.abs(perUnit - Number(bomDefault.quantity_required || 0)) > 0.0005;
    const isPriceChanged =
      bomDefault && Math.abs(unitPrice - Number(bomDefault.unit_cost || 0)) > 0.005;

    return {
      id: sub.id || subId,
      subProductId: subId,
      sku: sub.sub_product_sku || catalogSub?.sku || '',
      name: sub.sub_product_name || catalogSub?.name || '',
      uom: sub.uom || catalogSub?.uom || 'Units',
      perUnit,
      totalNeeded,
      rawTotalInput: hasExplicitTotal ? String(sub.total_required) : String(totalNeeded),
      inStock,
      rawStockInput: rawStockInput === '' ? '' : String(rawStockInput),
      shortfall,
      unitPrice,
      rawPriceInput: rawPriceInput === '' ? '' : String(rawPriceInput),
      totalPrice,
      isModified: Boolean(isQtyChanged || isPriceChanged)
    };
  });

  const rowSubValue = computedSubs.reduce((sum, s) => sum + s.totalPrice, 0);
  const rowUnitSubCost = qtyNum > 0
    ? rowSubValue / qtyNum
    : computedSubs.reduce((sum, s) => sum + s.perUnit * s.unitPrice, 0);
  const rowShortages = computedSubs.filter((s) => s.shortfall > 0).length;
  const hasAnyModified = computedSubs.some((s) => s.isModified);

  const handleQtyChange = (sub, nextRaw) => {
    if (!onUpdateSubMaterial) return;
    if (nextRaw === '') {
      onUpdateSubMaterial(sub.subProductId, { total_required: '', quantity_per_unit: 0 });
      return;
    }
    const nextTotal = Math.max(0, Number(nextRaw));
    if (Number.isNaN(nextTotal)) return;
    const nextPerUnit = qtyNum > 0 ? roundTo(nextTotal / qtyNum, 4) : sub.perUnit;
    onUpdateSubMaterial(sub.subProductId, {
      total_required: nextRaw,
      quantity_per_unit: nextPerUnit
    });
  };

  const handleStockChange = (sub, nextRaw) => {
    if (!onUpdateStock) return;
    if (nextRaw === '') {
      onUpdateStock(sub.subProductId, '');
      return;
    }
    const nextStock = Math.max(0, Number(nextRaw));
    if (Number.isNaN(nextStock)) return;
    onUpdateStock(sub.subProductId, nextRaw);
  };

  const handlePriceChange = (sub, nextRaw) => {
    if (!onUpdateSubMaterial) return;
    if (nextRaw === '') {
      onUpdateSubMaterial(sub.subProductId, { unit_price: '' });
      return;
    }
    const nextPrice = Math.max(0, Number(nextRaw));
    if (Number.isNaN(nextPrice)) return;
    onUpdateSubMaterial(sub.subProductId, { unit_price: nextRaw });
  };

  return (
    <div className="rounded-md border border-indigo-200/80 bg-indigo-50/20 overflow-hidden">
      <div className="px-2.5 py-1.5 bg-indigo-50/70 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2 text-[10px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-indigo-950">
            {computedSubs.length} Sub-Material{computedSubs.length === 1 ? '' : 's'}
          </span>
          <span className="text-indigo-700/80">
            (₹{rowUnitSubCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}/unit)
          </span>
          {rowShortages === 0 ? (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
              <CheckCircle2 className="h-2.5 w-2.5" /> In Stock
            </span>
          ) : (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-rose-50 text-rose-700 border border-rose-200 font-semibold">
              <AlertTriangle className="h-2.5 w-2.5" /> {rowShortages} Short
            </span>
          )}
          {editable && (
            <span className="px-1.5 py-0.2 rounded bg-white/90 text-indigo-700 border border-indigo-200 font-medium">
              Editable Qty, Stock &amp; ₹
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {editable && hasAnyModified && onResetToBom && (
            <button
              type="button"
              onClick={onResetToBom}
              title="Reset quantities and prices back to Product BOM defaults"
              className="px-1.5 py-0.5 rounded bg-white border border-amber-200 text-amber-700 hover:bg-amber-50 font-semibold inline-flex items-center gap-1"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              Reset BOM
            </button>
          )}
          <span className="font-bold text-indigo-950">
            Sub-Total: ₹{rowSubValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </span>
          {onToggleRow && (
            <button
              type="button"
              onClick={onToggleRow}
              aria-expanded={!isCollapsed}
              className="px-1.5 py-0.5 rounded bg-white border border-indigo-200 text-indigo-700 hover:bg-indigo-100 font-semibold inline-flex items-center gap-1"
            >
              {isCollapsed ? <Eye className="h-2.5 w-2.5" /> : <EyeOff className="h-2.5 w-2.5" />}
              {isCollapsed ? 'Show' : 'Hide'}
            </button>
          )}
        </div>
      </div>

      {!isCollapsed && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[11px]">
            <thead className="bg-white/80 text-slate-500 border-b border-indigo-100/80 text-[10px]">
              <tr>
                <th scope="col" className="pl-2.5 pr-1 py-1 w-7 font-semibold">#</th>
                <th scope="col" className="px-1.5 py-1 font-semibold">Sub-Material</th>
                <th scope="col" className="px-1.5 py-1 text-center font-semibold whitespace-nowrap">Qty Needed</th>
                <th scope="col" className="px-1.5 py-1 text-center font-semibold whitespace-nowrap">Stock</th>
                <th scope="col" className="px-1.5 py-1 text-right font-semibold whitespace-nowrap">Unit ₹</th>
                <th scope="col" className="pl-1.5 pr-2.5 py-1 text-right font-semibold whitespace-nowrap">Total ₹</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-indigo-100/60 bg-white">
              {computedSubs.map((sub, sIdx) => (
                <tr key={sub.id} className="hover:bg-indigo-50/25">
                  <td className="pl-2.5 pr-1 py-1.5 font-mono text-[10px] font-semibold text-indigo-600 align-top">
                    {sIdx + 1})
                  </td>
                  <td className="px-1.5 py-1.5 align-top">
                    <span className="font-medium text-slate-900 block leading-snug">{sub.name}</span>
                    <span className="font-mono text-[9px] text-slate-500">{sub.sku}</span>
                  </td>
                  <td className="px-1.5 py-1.5 text-center whitespace-nowrap align-top">
                    {editable ? (
                      <div className="inline-flex flex-col items-center gap-0.5">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            aria-label={`Qty needed for ${sub.name}`}
                            value={sub.rawTotalInput}
                            onChange={(e) => handleQtyChange(sub, e.target.value)}
                            className="w-16 px-1.5 py-0.5 border border-indigo-200 rounded text-[11px] text-center font-bold text-slate-900 bg-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                          />
                          <span className="text-[10px] text-slate-500">{sub.uom}</span>
                        </div>
                        <span className="text-[9px] font-mono text-slate-400">
                          {sub.perUnit.toLocaleString(undefined, { maximumFractionDigits: 4 })}/u &times; {qtyNum}
                        </span>
                      </div>
                    ) : (
                      <>
                        <span className="font-bold text-slate-900 block">
                          {sub.totalNeeded.toLocaleString(undefined, { maximumFractionDigits: 4 })} {sub.uom}
                        </span>
                        <span className="text-[9px] font-mono text-slate-400">
                          {sub.perUnit.toLocaleString(undefined, { maximumFractionDigits: 4 })}/u &times; {qtyNum}
                        </span>
                      </>
                    )}
                  </td>
                  <td className="px-1.5 py-1.5 text-center whitespace-nowrap align-top">
                    {editable ? (
                      <div className="inline-flex flex-col items-center gap-0.5">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          aria-label={`Inventory stock for ${sub.name}`}
                          value={sub.rawStockInput}
                          onChange={(e) => handleStockChange(sub, e.target.value)}
                          className="w-16 px-1.5 py-0.5 border border-indigo-200 rounded text-[11px] text-center font-medium text-slate-800 bg-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                        />
                        {sub.shortfall > 0 ? (
                          <span className="inline-block text-[9px] font-bold text-rose-700 bg-rose-50 px-1 rounded border border-rose-200">
                            -{sub.shortfall.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                          </span>
                        ) : (
                          <span className="inline-block text-[9px] font-semibold text-emerald-700 bg-emerald-50 px-1 rounded border border-emerald-200">
                            OK
                          </span>
                        )}
                      </div>
                    ) : (
                      <>
                        <span className="text-slate-700 font-medium block">
                          {sub.inStock.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                        </span>
                        {sub.shortfall > 0 ? (
                          <span className="inline-block text-[9px] font-bold text-rose-700 bg-rose-50 px-1 rounded border border-rose-200">
                            -{sub.shortfall.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                          </span>
                        ) : (
                          <span className="inline-block text-[9px] font-semibold text-emerald-700 bg-emerald-50 px-1 rounded border border-emerald-200">
                            OK
                          </span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="px-1.5 py-1.5 text-right text-slate-600 whitespace-nowrap align-top">
                    {editable ? (
                      <div className="inline-flex items-center justify-end gap-0.5">
                        <span className="text-[10px] text-slate-400">₹</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          aria-label={`Unit price for ${sub.name}`}
                          value={sub.rawPriceInput}
                          onChange={(e) => handlePriceChange(sub, e.target.value)}
                          className="w-20 px-1.5 py-0.5 border border-indigo-200 rounded text-[11px] text-right font-medium text-slate-800 bg-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                        />
                      </div>
                    ) : (
                      <>₹{sub.unitPrice.toLocaleString(undefined, { maximumFractionDigits: 2 })}</>
                    )}
                  </td>
                  <td className="pl-1.5 pr-2.5 py-1.5 text-right font-semibold text-slate-900 whitespace-nowrap align-top">
                    ₹{sub.totalPrice.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * Slim combined summary strip at the bottom of Quotation / PO line items.
 */
export function CombinedSubMaterialsStrip({ summary, label = 'Combined Sub-Materials', showSubMaterials = true }) {
  if (!showSubMaterials || !summary) return null;

  return (
    <>
      {summary.rows.length > 0 && (
        <div className="px-4 py-2.5 bg-indigo-50/60 border-t border-indigo-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-950">
              <Layers className="h-3.5 w-3.5 text-indigo-700" />
              {label} ({summary.rows.length} unique)
            </span>
            {summary.shortageCount === 0 ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                <CheckCircle2 className="h-3 w-3" /> All In Stock
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                <AlertTriangle className="h-3 w-3" /> {summary.shortageCount} Shortage{summary.shortageCount === 1 ? '' : 's'}
                {' · '}Est. Procurement: ₹{summary.totalShortfallCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}
              </span>
            )}
          </div>
          <div className="font-bold text-indigo-950">
            Total Sub-Materials Value: ₹{summary.totalSubValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </div>
        </div>
      )}

      {summary.rawRows.length > 0 && (
        <details className="border-t border-slate-200 bg-slate-50/50 px-4 py-2.5 text-xs">
          <summary className="cursor-pointer font-semibold text-slate-700 text-[11px]">
            Additional Raw Materials / Consumables ({summary.rawRows.length} items)
          </summary>
          <div className="mt-2 overflow-x-auto bg-white rounded border border-slate-200">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th scope="col" className="px-3 py-1.5">Material</th>
                  <th scope="col" className="px-3 py-1.5 text-center">Total Needed</th>
                  <th scope="col" className="px-3 py-1.5 text-center">In Stock</th>
                  <th scope="col" className="px-3 py-1.5 text-right">Unit Cost</th>
                  <th scope="col" className="px-3 py-1.5 text-right">Total Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.rawRows.map((rm) => (
                  <tr key={rm.raw_material_id}>
                    <td className="px-3 py-1.5">
                      <span className="font-medium text-slate-900">{rm.name}</span>{' '}
                      <span className="font-mono text-[10px] text-slate-400">({rm.sku})</span>
                    </td>
                    <td className="px-3 py-1.5 text-center font-medium">
                      {rm.total_required} {rm.uom}
                    </td>
                    <td className="px-3 py-1.5 text-center">
                      <span className={rm.is_available ? 'text-emerald-700 font-medium' : 'text-rose-700 font-semibold'}>
                        {rm.current_stock} {rm.uom}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-right">₹{rm.unit_cost.toLocaleString()}</td>
                    <td className="px-3 py-1.5 text-right font-semibold">₹{rm.total_price.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}
