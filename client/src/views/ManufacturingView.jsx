// client/src/views/ManufacturingView.jsx
import React, { useState, useEffect } from 'react';
import { api } from '../services/api';
import { 
  Boxes, 
  Search, 
  CheckCircle2, 
  AlertTriangle, 
  ShoppingCart, 
  Play, 
  Clock, 
  Hammer, 
  ArrowRight,
  RefreshCw,
  History,
  Download,
  Layers,
  Activity
} from 'lucide-react';
import { hasPermission } from '../utils/rbac';
import Pagination, { usePagination } from '../components/Pagination';
import { exportToCsv } from '../utils/exportCsv';
import AdjacentSubMaterialsPanel, {
  SubMaterialsToggleButton,
  rescaleItemSubMaterials
} from '../components/AdjacentSubMaterialsPanel';

export default function ManufacturingView({
  currentUser,
  mode = 'manufacturing',
  initialPO,
  onViewWorkOrder,
  onOpenAudit,
  onNavigateTab
}) {
  const [subTab, setSubTab] = useState(() => (mode === 'mrp' || initialPO?.id ? 'lookup' : 'work_orders'));
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [workOrders, setWorkOrders] = useState([]);
  const [requisitions, setRequisitions] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showSubMaterials, setShowSubMaterials] = useState(true);
  const [collapsedSubRows, setCollapsedSubRows] = useState({});

  const toggleRowSubMaterials = (rowKey) => {
    setCollapsedSubRows((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  };

  // Selected PO
  const [selectedPOId, setSelectedPOId] = useState(initialPO?.id || '');
  const [lookupResult, setLookupResult] = useState(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [bomSearch, setBomSearch] = useState('');
  const [bomAvailabilityFilter, setBomAvailabilityFilter] = useState('');

  const filteredSubAssemblies = (lookupResult?.sub_assemblies || []).filter((sub) => {
    const matchesSearch = !bomSearch || sub.name?.toLowerCase().includes(bomSearch.toLowerCase()) || sub.sku?.toLowerCase().includes(bomSearch.toLowerCase());
    const matchesAvail = !bomAvailabilityFilter || (bomAvailabilityFilter === 'available' ? sub.is_available : !sub.is_available);
    return matchesSearch && matchesAvail;
  });

  const filteredMaterials = (lookupResult?.materials || []).filter((m) => {
    const matchesSearch = !bomSearch || m.name?.toLowerCase().includes(bomSearch.toLowerCase()) || m.sku?.toLowerCase().includes(bomSearch.toLowerCase());
    const matchesAvail = !bomAvailabilityFilter || (bomAvailabilityFilter === 'available' ? m.is_available : !m.is_available);
    return matchesSearch && matchesAvail;
  });

  const subAssembliesPagination = usePagination(filteredSubAssemblies, 10);
  const materialsPagination = usePagination(filteredMaterials, 10);

  // Requisition
  const [requisitionRemarks, setRequisitionRemarks] = useState('');
  const [reqSubmitting, setReqSubmitting] = useState(false);
  const [reqSuccessMsg, setReqSuccessMsg] = useState('');

  // Launch Work order
  const [operatorName, setOperatorName] = useState('Production Line Tech A');
  const [launchingWO, setLaunchingWO] = useState(false);

  const loadBaseData = async () => {
    setLoading(true);
    try {
      const [poRes, woRes, reqRes, prodRes] = await Promise.all([
        api.getPurchaseOrders(),
        api.getWorkOrders(),
        api.getRequisitions(),
        api.getProducts()
      ]);
      setPurchaseOrders(poRes.data || []);
      setWorkOrders(woRes.data || []);
      setRequisitions(reqRes.data || []);
      setProducts(prodRes.data || []);
    } catch (err) {
      alert('Failed to load manufacturing data: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBaseData();
  }, []);

  useEffect(() => {
    if (initialPO?.id) {
      setSelectedPOId(initialPO.id);
      setSubTab('lookup');
      handleCheckMaterials(initialPO.id);
    }
  }, [initialPO]);

  useEffect(() => {
    if (!initialPO?.id) {
      setSubTab(mode === 'mrp' ? 'lookup' : 'work_orders');
    }
  }, [mode]);

  const handleSelectSubTab = (nextSubTab) => {
    setSubTab(nextSubTab);
    if (onNavigateTab) {
      const targetMode = nextSubTab === 'work_orders' ? 'manufacturing' : 'mrp';
      if (targetMode !== mode) {
        onNavigateTab(targetMode);
      }
    }
  };

  const handleCheckMaterials = async (poId, focusProductId = null) => {
    const idToUse = poId || selectedPOId;
    if (!idToUse) return;
    setLookupLoading(true);
    setReqSuccessMsg('');
    try {
      const payload = { po_id: idToUse };
      if (focusProductId) {
        payload.product_id = focusProductId;
      }
      const res = await api.checkMaterials(payload);
      setLookupResult(res.data);
    } catch (err) {
      alert('Material lookup failed: ' + err.message);
    } finally {
      setLookupLoading(false);
    }
  };

  const handleRaiseRequisition = async (targetPoItem = null) => {
    if (!lookupResult || !selectedPOId) return;
    setReqSubmitting(true);
    setReqSuccessMsg('');
    try {
      let shortfallMaterials = [];
      let shortfallSubs = [];

      if (targetPoItem) {
        const evalQty = targetPoItem.remaining_qty > 0 ? targetPoItem.remaining_qty : targetPoItem.ordered_qty;
        const matchedProd = products.find((p) => Number(p.id) === Number(targetPoItem.product_id));
        const itemSubs =
          targetPoItem.remaining_qty > 0 && targetPoItem.remaining_qty < targetPoItem.ordered_qty
            ? rescaleItemSubMaterials(targetPoItem.sub_materials || [], targetPoItem.remaining_qty)
            : targetPoItem.sub_materials || matchedProd?.sub_assemblies || [];

        shortfallSubs = itemSubs
          .map((s) => {
            const perUnit = Number(s.quantity_per_unit ?? s.quantity_required ?? 0);
            const totalReq =
              s.total_required !== undefined && s.total_required !== null
                ? Number(s.total_required)
                : perUnit * evalQty;
            const stock = Number(s.current_stock ?? 0);
            const shortfall = Math.max(0, totalReq - stock);
            const unitCost = Number(s.unit_price ?? s.unit_cost ?? 0);
            return {
              item_type: 'sub_product',
              sub_product_id: Number(s.sub_product_id),
              shortfall_qty: shortfall,
              total_required: totalReq,
              current_stock: stock,
              unit_cost: unitCost,
              shortfall_cost: shortfall * unitCost
            };
          })
          .filter((s) => s.shortfall_qty > 0);

        shortfallMaterials = (matchedProd?.bom || [])
          .map((b) => {
            const totalReq = Number(b.quantity_required || 0) * evalQty;
            const stock = Number(b.current_stock || 0);
            const shortfall = Math.max(0, totalReq - stock);
            const unitCost = Number(b.unit_cost || 0);
            return {
              item_type: 'raw_material',
              raw_material_id: Number(b.raw_material_id),
              shortfall_qty: shortfall,
              total_required: totalReq,
              current_stock: stock,
              unit_cost: unitCost,
              shortfall_cost: shortfall * unitCost
            };
          })
          .filter((m) => m.shortfall_qty > 0);
      } else {
        shortfallMaterials = (lookupResult.materials || [])
          .filter((m) => m.shortfall > 0)
          .map((m) => ({
            item_type: 'raw_material',
            raw_material_id: m.raw_material_id,
            shortfall_qty: m.shortfall,
            total_required: m.total_required,
            current_stock: m.current_stock,
            unit_cost: m.unit_cost,
            shortfall_cost: m.shortfall_cost
          }));

        shortfallSubs = (lookupResult.sub_assemblies || [])
          .filter((s) => s.shortfall > 0)
          .map((s) => ({
            item_type: 'sub_product',
            sub_product_id: s.sub_product_id,
            shortfall_qty: s.shortfall,
            total_required: s.total_required,
            current_stock: s.current_stock,
            unit_cost: s.unit_cost,
            shortfall_cost: s.shortfall_cost
          }));
      }

      const allShortfall = [...shortfallSubs, ...shortfallMaterials];

      if (allShortfall.length === 0) {
        alert('All sub-materials and raw materials are already in stock!');
        return;
      }

      const defaultRemark = targetPoItem
        ? `Shortfall materials requested for ${targetPoItem.name} (${targetPoItem.sku})`
        : 'Sub-materials & raw material shortfall requested from Inventory team';

      const res = await api.createRequisition({
        po_id: selectedPOId,
        requested_by: currentUser?.id || 1,
        items: allShortfall,
        remarks: requisitionRemarks || defaultRemark
      });
      const reqNum = res.data?.requisition_number || 'Request';
      setReqSuccessMsg(`${reqNum} sent to Inventory team (${allShortfall.length} missing item${allShortfall.length === 1 ? '' : 's'}). They can review and add stock under Inventory.`);
      setRequisitionRemarks('');
      await loadBaseData();
    } catch (err) {
      alert('Requisition failed: ' + err.message);
    } finally {
      setReqSubmitting(false);
    }
  };

  const handleFulfillRequisition = async (reqId) => {
    if (!window.confirm('Fulfill this material requisition and replenish warehouse stock?')) return;
    try {
      await api.fulfillRequisition(reqId);
      alert('Materials received into inventory stock!');
      loadBaseData();
      if (selectedPOId) handleCheckMaterials(selectedPOId);
    } catch (err) {
      alert('Fulfillment failed: ' + err.message);
    }
  };

  const [launchingProductId, setLaunchingProductId] = useState(null);

  const handleStartWorkOrder = async (targetItem = null) => {
    if (!selectedPOId || !lookupResult) return;

    const poItems = lookupResult.po_items || [];
    const nextPendingItem =
      targetItem ||
      poItems.find((it) => !it.is_launched && it.is_bom_eligible) ||
      poItems.find((it) => !it.is_launched);

    if (!nextPendingItem) {
      alert('All product line items on this PO already have active Work Orders launched. Use a specific product row below if you intentionally need an additional batch.');
      return;
    }

    if (nextPendingItem.is_launched) {
      const ok = window.confirm(
        `"${nextPendingItem.name}" already has ${nextPendingItem.launched_work_orders?.length || 1} Work Order(s) (${nextPendingItem.launched_qty} / ${nextPendingItem.ordered_qty} ${nextPendingItem.uom}). Launch an additional batch?`
      );
      if (!ok) return;
    }

    const launchQty =
      nextPendingItem.remaining_qty > 0
        ? nextPendingItem.remaining_qty
        : nextPendingItem.ordered_qty;

    setLaunchingWO(true);
    setLaunchingProductId(nextPendingItem.product_id);
    try {
      const res = await api.startWorkOrder({
        po_id: selectedPOId,
        product_id: nextPendingItem.product_id,
        target_quantity: launchQty,
        operator_name: operatorName
      });

      alert(res.message);
      setSubTab('work_orders');
      loadBaseData();
      onViewWorkOrder(res.data?.id);
    } catch (err) {
      alert('Failed to launch manufacturing: ' + err.message);
    } finally {
      setLaunchingWO(false);
      setLaunchingProductId(null);
    }
  };

  return (
    <div className="space-y-3.5">
      
      {/* Header (ShadCN style) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-slate-200/90 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-base font-semibold text-slate-900 tracking-tight">
              {mode === 'mrp'
                ? 'Stage 7: BOM Inventory Check & Material Requisitions'
                : 'Stage 8: 5-Level Manufacturing & Work Orders'}
            </h1>
            <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
              {mode === 'mrp' ? 'Inventory & MRP' : 'Floor Operations'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {mode === 'mrp'
              ? 'Explode Purchase Order BOMs against warehouse stock and raise shortfall material requisitions.'
              : 'Track active 5-level production work orders, operator assignments, and floor progress.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('production_dashboard')}
              className="h-8 px-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md text-xs font-medium flex items-center gap-1 shadow-xs"
            >
              <Activity className="h-3.5 w-3.5 text-indigo-600" /> Production Dashboard
            </button>
          )}
          {onOpenAudit && (
            <button
              onClick={() => onOpenAudit(mode === 'mrp' ? 'inventory' : 'manufacturing')}
              className="h-8 px-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md text-xs font-medium flex items-center gap-1 shadow-xs"
            >
              <History className="h-3.5 w-3.5" /> {mode === 'mrp' ? 'MRP Audit Trail' : 'Floor Audit Trail'}
            </button>
          )}

          {/* Subtabs */}
          <div className="flex bg-slate-100 p-0.5 rounded-md border border-slate-200 text-xs">
            <button
              onClick={() => handleSelectSubTab('lookup')}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                subTab === 'lookup' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              BOM Check
            </button>
            <button
              onClick={() => handleSelectSubTab('requisitions')}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                subTab === 'requisitions' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Inventory Requests ({requisitions.length})
            </button>
            <button
              onClick={() => handleSelectSubTab('work_orders')}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                subTab === 'work_orders' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Work Orders ({workOrders.length})
            </button>
          </div>
        </div>
      </div>

      {/* SUBTAB 1: BOM LOOKUP */}
      {subTab === 'lookup' && (
        <div className="space-y-3.5">
          <div className="bg-white p-3.5 rounded-lg border border-slate-200/90 shadow-xs flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Select Purchase Order to Run Inventory Check:
              </label>
              <select
                value={selectedPOId}
                onChange={(e) => {
                  setSelectedPOId(e.target.value);
                  handleCheckMaterials(e.target.value);
                }}
                className="w-full p-2 border border-slate-200 rounded-md text-xs font-medium focus:ring-1 focus:ring-slate-900"
              >
                <option value="">-- Choose Purchase Order --</option>
                {purchaseOrders.map((po) => (
                  <option key={po.id} value={po.id}>{po.po_number}: {po.customer_name} (Ref: {po.customer_po_reference})</option>
                ))}
              </select>
            </div>

            <button
              onClick={() => handleCheckMaterials()}
              disabled={!selectedPOId || lookupLoading}
              className="h-8 px-3 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium text-xs shadow-xs flex items-center justify-center gap-1.5 self-end sm:self-auto disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${lookupLoading ? 'animate-spin' : ''}`} /> Run Check
            </button>
          </div>

          {lookupLoading ? (
            <div className="bg-white p-6 text-center text-xs text-slate-500 rounded-lg border border-slate-200">
              Checking warehouse stock...
            </div>
          ) : lookupResult ? (
            <div className="space-y-3.5">
              {/* Status Banner (Compact ShadCN style) */}
              {(() => {
                const unlaunchedItems = (lookupResult.po_items || []).filter((it) => !it.is_launched);
                const nextReadyItem = unlaunchedItems.find((it) => it.is_bom_eligible);
                const pendingForThisPO = requisitions.filter(
                  (r) => String(r.po_id) === String(selectedPOId) && r.status === 'pending_purchase'
                );
                const canAskInventory =
                  !lookupResult.is_eligible_for_manufacturing &&
                  hasPermission(currentUser, 'inventory', 'requisition');

                return (
                  <div className="space-y-2.5">
                    <div className={`p-3.5 rounded-lg border flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                      lookupResult.material_status === 'full'
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                        : (lookupResult.material_status === 'partial'
                            ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                            : 'bg-rose-50/70 border-rose-200 text-rose-900')
                    }`}>
                      <div className="flex items-center gap-2.5">
                        {lookupResult.material_status === 'full' ? (
                          <CheckCircle2 className="h-5 w-5 text-emerald-600 flex-shrink-0" />
                        ) : (
                          <AlertTriangle className="h-5 w-5 text-amber-600 flex-shrink-0" />
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-xs font-bold">
                              {lookupResult.all_items_launched
                                ? 'All PO Line Items Already Launched — Select any row below for BOM review or extra batch'
                                : lookupResult.no_bom_required
                                ? 'Ready to Launch Work Order (No Raw Material / Sub-Product BOM configured for selection)'
                                : lookupResult.material_status === 'full'
                                ? 'Fully Available in Warehouse — Eligible to Start Manufacturing!'
                                : lookupResult.material_status === 'partial'
                                ? 'Partially Available — Sub-Product or Material Shortfall Detected'
                                : 'Not Found in Inventory — Full Procurement Required'}
                            </h3>
                            {pendingForThisPO.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleSelectSubTab('requisitions')}
                                className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/90 text-amber-900 border border-amber-300 hover:bg-white"
                              >
                                {pendingForThisPO.length} Pending Inventory Request ({pendingForThisPO[0].requisition_number})
                              </button>
                            )}
                          </div>
                          <p className="text-[11px] opacity-80 mt-0.5">
                            {lookupResult.total_sub_assemblies_count > 0 && (
                              <span className="mr-2">
                                <strong>Sub-Products:</strong> {lookupResult.available_sub_assemblies_count} of {lookupResult.total_sub_assemblies_count} ready.
                              </span>
                            )}
                            <span>
                              <strong>Raw Materials:</strong> {lookupResult.available_materials_count} of {lookupResult.total_materials_count} in stock.
                            </span>
                            {lookupResult.total_shortfall_cost > 0 && (
                              <span className="ml-2 font-semibold">
                                Total Shortfall Cost: ₹{Number(lookupResult.total_shortfall_cost).toLocaleString()}
                              </span>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {canAskInventory && (
                          <button
                            type="button"
                            onClick={() => handleRaiseRequisition(null)}
                            disabled={reqSubmitting}
                            className="h-8 px-3.5 bg-amber-600 hover:bg-amber-500 text-white rounded-md font-semibold text-xs shadow-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                          >
                            <ShoppingCart className="h-3.5 w-3.5" />
                            {reqSubmitting ? 'Sending...' : 'Request Missing Materials from Inventory Team'}
                          </button>
                        )}
                        {nextReadyItem && hasPermission(currentUser, 'manufacturing', 'start') && (
                          <button
                            type="button"
                            onClick={() => handleStartWorkOrder(nextReadyItem)}
                            disabled={launchingWO}
                            className="h-8 px-3.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md font-semibold text-xs shadow-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                          >
                            <Play className="h-3 w-3 fill-current" />
                            {launchingWO
                              ? 'Starting...'
                              : `Start WO: ${nextReadyItem.sku} (${nextReadyItem.remaining_qty})`}
                          </button>
                        )}
                      </div>
                    </div>

                    {reqSuccessMsg && (
                      <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-2 font-medium">
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                          <span>{reqSuccessMsg}</span>
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSelectSubTab('requisitions')}
                            className="h-7 px-2.5 bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 rounded text-[11px] font-semibold"
                          >
                            View Inventory Requests
                          </button>
                          {onNavigateTab && (
                            <button
                              type="button"
                              onClick={() => onNavigateTab('inventory_products')}
                              className="h-7 px-2.5 bg-emerald-700 text-white hover:bg-emerald-600 rounded text-[11px] font-semibold"
                            >
                              Open Inventory
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* SECTION 0: PO LINE ITEMS & PER-PRODUCT WORK ORDER LAUNCH (WITH ADJACENT SUB-MATERIALS) */}
              {lookupResult.po_items && lookupResult.po_items.length > 0 && (
                <div className="bg-white rounded-lg border border-slate-200/90 shadow-xs overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-slate-50/70 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-900">
                        PO Line Items &amp; Production Queue ({lookupResult.po_items.length} Product{lookupResult.po_items.length === 1 ? '' : 's'})
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        {showSubMaterials
                          ? 'Required sub-materials (1, 2, 3...) appear adjacent to each ordered End Product. Launch individual 5-stage Work Orders below.'
                          : 'Launch individual 5-stage Work Orders per ordered product or inspect product-specific BOM availability.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <SubMaterialsToggleButton
                        show={showSubMaterials}
                        onToggle={() => setShowSubMaterials((v) => !v)}
                        count={lookupResult.sub_assemblies?.length || 0}
                      />
                      {lookupResult.focused_product_id && (
                        <button
                          type="button"
                          onClick={() => handleCheckMaterials(selectedPOId, null)}
                          className="h-8 px-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md text-xs font-medium"
                        >
                          Show All PO Items BOM
                        </button>
                      )}
                    </div>
                  </div>

                  {showSubMaterials ? (
                    <>
                      <div className="hidden md:grid md:grid-cols-12 bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-semibold text-slate-600">
                        <div className="md:col-span-5 px-3.5 py-2">
                          End Product, Ordered Qty &amp; Work Order Actions
                        </div>
                        <div className="md:col-span-7 px-3.5 py-2 md:border-l border-slate-200/80 flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 text-indigo-900">
                            <Layers className="h-3.5 w-3.5 text-indigo-600" />
                            Required Sub-Materials (1, 2, 3...) — Qty, Stock &amp; Price
                          </span>
                          <span className="text-[10px] font-normal text-slate-500">Adjacent to each End Product</span>
                        </div>
                      </div>

                      <div className="divide-y divide-slate-200">
                        {lookupResult.po_items.map((pi, idx) => {
                          const isFocused = Number(lookupResult.focused_product_id) === Number(pi.product_id);
                          const isLaunchingThis = launchingWO && Number(launchingProductId) === Number(pi.product_id);
                          const matchedProd = products.find((p) => Number(p.id) === Number(pi.product_id));
                          const rowKey = `mrp-${pi.id || pi.product_id}`;

                          return (
                            <div
                              key={pi.id || pi.product_id}
                              className={`grid grid-cols-1 md:grid-cols-12 ${isFocused ? 'bg-sky-50/35' : 'hover:bg-slate-50/40'}`}
                            >
                              <div className="md:col-span-5 p-3.5 space-y-2.5">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-start gap-2 min-w-0">
                                    <span className="mt-0.5 inline-flex items-center justify-center w-6 h-6 rounded-md bg-slate-900 text-white font-mono text-[11px] font-semibold shrink-0">
                                      {idx + 1}
                                    </span>
                                    <div className="min-w-0">
                                      <p className="font-semibold text-xs text-slate-900">{pi.name}</p>
                                      <span className="font-mono text-[10px] text-slate-500">{pi.sku}</span>
                                    </div>
                                  </div>
                                  {pi.no_bom_required ? (
                                    <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
                                      Direct Ready
                                    </span>
                                  ) : pi.is_bom_eligible ? (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                                      In Stock
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
                                      {pi.shortfall_count} Shortfall
                                    </span>
                                  )}
                                </div>

                                <div className="grid grid-cols-2 gap-2 pl-8 text-[11px]">
                                  <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1">
                                    <span className="block text-[9px] uppercase text-slate-400 font-semibold">Ordered</span>
                                    <span className="font-semibold text-slate-900">{pi.ordered_qty} {pi.uom}</span>
                                  </div>
                                  <div className="bg-slate-50 border border-slate-200 rounded px-2 py-1">
                                    <span className="block text-[9px] uppercase text-slate-400 font-semibold">Remaining</span>
                                    {pi.remaining_qty > 0 ? (
                                      <span className="font-semibold text-amber-700">{pi.remaining_qty} {pi.uom}</span>
                                    ) : (
                                      <span className="font-semibold text-emerald-700">0 (Covered)</span>
                                    )}
                                  </div>
                                </div>

                                {pi.launched_work_orders && pi.launched_work_orders.length > 0 && (
                                  <div className="pl-8 flex flex-wrap items-center gap-1">
                                    <span className="text-[10px] text-slate-500 mr-1">WOs:</span>
                                    {pi.launched_work_orders.map((w) => (
                                      <button
                                        key={w.id}
                                        type="button"
                                        onClick={() => onViewWorkOrder && onViewWorkOrder(w.id)}
                                        className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-sky-50 text-sky-700 hover:bg-sky-100 border border-sky-200 cursor-pointer"
                                        title={`Open ${w.work_order_number} (${w.target_quantity} ${pi.uom} • ${w.status})`}
                                      >
                                        {w.work_order_number} ({w.target_quantity})
                                      </button>
                                    ))}
                                  </div>
                                )}

                                <div className="pl-8 flex flex-wrap items-center gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => handleCheckMaterials(selectedPOId, pi.product_id)}
                                    className={`h-7 px-2 rounded-md text-[11px] font-medium border ${
                                      isFocused
                                        ? 'bg-sky-600 text-white border-sky-600'
                                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                    }`}
                                  >
                                    Inspect BOM
                                  </button>
                                  {!pi.is_bom_eligible && !pi.no_bom_required && hasPermission(currentUser, 'inventory', 'requisition') && (
                                    <button
                                      type="button"
                                      disabled={reqSubmitting}
                                      onClick={() => handleRaiseRequisition(pi)}
                                      className="h-7 px-2.5 rounded-md text-[11px] font-semibold bg-amber-600 hover:bg-amber-500 text-white inline-flex items-center gap-1 disabled:opacity-50"
                                    >
                                      <ShoppingCart className="h-3 w-3" />
                                      Ask Inventory
                                    </button>
                                  )}
                                  {hasPermission(currentUser, 'manufacturing', 'start') && (
                                    <button
                                      type="button"
                                      disabled={launchingWO || !pi.is_bom_eligible}
                                      onClick={() => handleStartWorkOrder(pi)}
                                      className={`h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed ${
                                        pi.is_launched
                                          ? 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                      }`}
                                    >
                                      <Play className="h-3 w-3 fill-current" />
                                      {isLaunchingThis
                                        ? 'Starting...'
                                        : pi.is_launched
                                        ? `+ Batch (${pi.ordered_qty})`
                                        : `Start WO (${pi.remaining_qty})`}
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="md:col-span-7 p-3.5 md:border-l border-t md:border-t-0 border-slate-200/80 bg-slate-50/30">
                                <AdjacentSubMaterialsPanel
                                  product={matchedProd}
                                  products={products}
                                  orderQty={pi.remaining_qty > 0 ? pi.remaining_qty : pi.ordered_qty}
                                  subMaterials={
                                    pi.remaining_qty > 0 && pi.remaining_qty < pi.ordered_qty
                                      ? rescaleItemSubMaterials(pi.sub_materials, pi.remaining_qty)
                                      : pi.sub_materials
                                  }
                                  isCollapsed={Boolean(collapsedSubRows[rowKey])}
                                  onToggleRow={() => toggleRowSubMaterials(rowKey)}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50/50 text-slate-600 font-semibold border-b border-slate-200/70 text-[11px]">
                          <tr>
                            <th className="px-3 py-2 w-8 text-center">#</th>
                            <th className="px-3 py-2">Product</th>
                            <th className="px-3 py-2 text-center">Ordered</th>
                            <th className="px-3 py-2">Launched Work Orders</th>
                            <th className="px-3 py-2 text-center">Remaining</th>
                            <th className="px-3 py-2 text-center">BOM Ready</th>
                            <th className="px-3 py-2 text-right">Launch / BOM</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {lookupResult.po_items.map((pi, idx) => {
                            const isFocused = Number(lookupResult.focused_product_id) === Number(pi.product_id);
                            const isLaunchingThis = launchingWO && Number(launchingProductId) === Number(pi.product_id);
                            return (
                              <tr key={pi.id || pi.product_id} className={isFocused ? 'bg-sky-50/40' : 'hover:bg-slate-50/50'}>
                                <td className="px-3 py-2 text-center font-mono text-[11px] text-slate-400">{idx + 1}</td>
                                <td className="px-3 py-2">
                                  <p className="font-semibold text-slate-900">{pi.name}</p>
                                  <span className="font-mono text-[10px] text-slate-500">{pi.sku}</span>
                                </td>
                                <td className="px-3 py-2 text-center font-medium text-slate-800 whitespace-nowrap">
                                  {pi.ordered_qty} {pi.uom}
                                </td>
                                <td className="px-3 py-2">
                                  {pi.launched_work_orders && pi.launched_work_orders.length > 0 ? (
                                    <div className="flex flex-wrap items-center gap-1">
                                      {pi.launched_work_orders.map((w) => (
                                        <button
                                          key={w.id}
                                          type="button"
                                          onClick={() => onViewWorkOrder && onViewWorkOrder(w.id)}
                                          className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-sky-50 text-sky-700 hover:bg-sky-100 border border-sky-200 cursor-pointer"
                                          title={`Open ${w.work_order_number} (${w.target_quantity} ${pi.uom} • ${w.status})`}
                                        >
                                          {w.work_order_number} ({w.target_quantity})
                                        </button>
                                      ))}
                                    </div>
                                  ) : (
                                    <span className="text-[11px] text-slate-400">Not launched yet</span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center whitespace-nowrap">
                                  {pi.remaining_qty > 0 ? (
                                    <span className="font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 text-[10px]">
                                      {pi.remaining_qty} {pi.uom}
                                    </span>
                                  ) : (
                                    <span className="font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 text-[10px]">
                                      0 (Covered)
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-center whitespace-nowrap">
                                  {pi.no_bom_required ? (
                                    <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                      Direct Ready
                                    </span>
                                  ) : pi.is_bom_eligible ? (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                      In Stock
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                                      {pi.shortfall_count} Shortfall
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right space-x-1.5 whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => handleCheckMaterials(selectedPOId, pi.product_id)}
                                    className={`h-7 px-2 rounded-md text-[11px] font-medium border ${
                                      isFocused
                                        ? 'bg-sky-600 text-white border-sky-600'
                                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                    }`}
                                  >
                                    Inspect BOM
                                  </button>
                                  {!pi.is_bom_eligible && !pi.no_bom_required && hasPermission(currentUser, 'inventory', 'requisition') && (
                                    <button
                                      type="button"
                                      disabled={reqSubmitting}
                                      onClick={() => handleRaiseRequisition(pi)}
                                      className="h-7 px-2.5 rounded-md text-[11px] font-semibold bg-amber-600 hover:bg-amber-500 text-white inline-flex items-center gap-1 disabled:opacity-50"
                                    >
                                      <ShoppingCart className="h-3 w-3" />
                                      Ask Inventory
                                    </button>
                                  )}
                                  {hasPermission(currentUser, 'manufacturing', 'start') && (
                                    <button
                                      type="button"
                                      disabled={launchingWO || !pi.is_bom_eligible}
                                      onClick={() => handleStartWorkOrder(pi)}
                                      className={`h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed ${
                                        pi.is_launched
                                          ? 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                      }`}
                                    >
                                      <Play className="h-3 w-3 fill-current" />
                                      {isLaunchingThis
                                        ? 'Starting...'
                                        : pi.is_launched
                                        ? `+ Batch (${pi.ordered_qty})`
                                        : `Start WO (${pi.remaining_qty})`}
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* SECTION 1: COMBINED SUB-PRODUCTS SUMMARY TABLE (Collapsible to avoid duplication below) */}
              {showSubMaterials && lookupResult.sub_assemblies && lookupResult.sub_assemblies.length > 0 && (
                <details className="bg-white rounded-lg border border-indigo-200/80 shadow-xs overflow-hidden">
                  <summary className="px-3.5 py-2.5 bg-indigo-50/40 cursor-pointer flex flex-wrap items-center justify-between gap-2 text-xs list-none">
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-indigo-600"></span>
                      <span className="font-semibold text-slate-900">
                        Combined Sub-Materials Shortfall Table &amp; CSV Export
                      </span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                        {lookupResult.sub_assemblies.length} Sub-Material{lookupResult.sub_assemblies.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <span className="text-[11px] text-indigo-700 font-medium">Click to expand / filter / export</span>
                  </summary>
                  <div className="p-3 space-y-2 border-t border-indigo-100">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <input
                        type="text"
                        placeholder="Filter BOM..."
                        value={bomSearch}
                        onChange={(e) => setBomSearch(e.target.value)}
                        className="h-7 px-2 text-xs bg-white border border-slate-200 rounded-md"
                      />
                      <select
                        value={bomAvailabilityFilter}
                        onChange={(e) => setBomAvailabilityFilter(e.target.value)}
                        className="h-7 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
                      >
                        <option value="">All Status</option>
                        <option value="available">Ready / Available</option>
                        <option value="shortage">Shortage</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          exportToCsv(
                            'bom_sub_assemblies',
                            [
                              { header: 'Name', accessor: 'name' },
                              { header: 'SKU', accessor: 'sku' },
                              { header: 'Category', accessor: 'category' },
                              { header: 'Required', accessor: (s) => `${s.total_required} ${s.uom}` },
                              { header: 'In Stock', accessor: (s) => `${s.current_stock} ${s.uom}` },
                              { header: 'Shortfall', accessor: (s) => `${s.shortfall} ${s.uom}` },
                              { header: 'Unit Cost', accessor: 'unit_cost' },
                              { header: 'Shortfall Cost', accessor: 'shortfall_cost' }
                            ],
                            filteredSubAssemblies
                          )
                        }
                        className="h-7 px-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md text-xs font-medium inline-flex items-center gap-1"
                      >
                        <Download className="h-3 w-3" /> Export
                      </button>
                    </div>

                    <div className="rounded-lg border border-indigo-100 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-indigo-50/60 text-slate-700 font-semibold border-b border-indigo-100">
                          <tr>
                            <th className="px-3 py-2 w-10 text-center">#</th>
                            <th className="px-3.5 py-2">Sub-Material / Component Name</th>
                            <th className="px-3.5 py-2">Module Role / Spec</th>
                            <th className="px-3.5 py-2 text-center">Required</th>
                            <th className="px-3.5 py-2 text-center">In Stock</th>
                            <th className="px-3.5 py-2 text-center">Shortfall</th>
                            <th className="px-3.5 py-2 text-right">Unit Cost</th>
                            <th className="px-3.5 py-2 text-right">Shortfall Cost</th>
                            <th className="px-3.5 py-2 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-indigo-50">
                          {subAssembliesPagination.paginatedItems.map((sub, idx) => (
                            <tr key={sub.sub_product_id} className="hover:bg-indigo-50/20">
                              <td className="px-3 py-2 text-center font-mono text-[11px] text-indigo-600 font-semibold">
                                {subAssembliesPagination.startIndex + idx + 1})
                              </td>
                              <td className="px-3.5 py-2">
                                <p className="font-semibold text-slate-900">{sub.name}</p>
                                <span className="font-mono text-[10px] text-indigo-600 bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-100">
                                  {sub.sku}
                                </span>
                              </td>
                              <td className="px-3.5 py-2 text-slate-600">
                                <p className="text-[11px] font-medium text-slate-800">{sub.category}</p>
                                <p className="text-[10px] text-slate-400">{sub.notes || 'Modular Sub-Assembly'}</p>
                              </td>
                              <td className="px-3.5 py-2 text-center font-medium text-slate-800">{sub.total_required} {sub.uom}</td>
                              <td className="px-3.5 py-2 text-center font-medium text-slate-700">{sub.current_stock} {sub.uom}</td>
                              <td className="px-3.5 py-2 text-center">
                                {sub.shortfall > 0 ? (
                                  <span className="font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200 text-[10px]">
                                    -{sub.shortfall} {sub.uom}
                                  </span>
                                ) : (
                                  <span className="text-emerald-700 font-semibold text-[10px] bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                                    Sufficient
                                  </span>
                                )}
                              </td>
                              <td className="px-3.5 py-2 text-right text-slate-600">₹{Number(sub.unit_cost).toLocaleString()}</td>
                              <td className="px-3.5 py-2 text-right font-semibold text-slate-900">
                                {sub.shortfall > 0 ? `₹${Number(sub.shortfall_cost).toLocaleString()}` : '—'}
                              </td>
                              <td className="px-3.5 py-2 text-center">
                                {sub.is_available ? (
                                  <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                                    Ready in Stock
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                                    Shortage
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <Pagination
                        currentPage={subAssembliesPagination.currentPage}
                        totalPages={subAssembliesPagination.totalPages}
                        totalItems={subAssembliesPagination.totalItems}
                        pageSize={subAssembliesPagination.pageSize}
                        onPageChange={subAssembliesPagination.setCurrentPage}
                      />
                    </div>
                  </div>
                </details>
              )}

              {/* SECTION 2: RAW MATERIALS & HARDWARE */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-slate-700"></span>
                    <h4 className="text-xs font-semibold text-slate-900 tracking-tight">
                      Raw Materials, Consumables & Packaging Items
                    </h4>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                      Inventory Items ({lookupResult.materials?.length || 0})
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 font-medium flex items-center gap-2">
                    {lookupResult.available_materials_count} of {lookupResult.total_materials_count} materials available
                    <button
                      type="button"
                      onClick={() =>
                        exportToCsv(
                          'bom_raw_materials',
                          [
                            { header: 'Name', accessor: 'name' },
                            { header: 'SKU', accessor: 'sku' },
                            { header: 'Required', accessor: (m) => `${m.total_required} ${m.uom}` },
                            { header: 'In Stock', accessor: (m) => `${m.current_stock} ${m.uom}` },
                            { header: 'Shortfall', accessor: (m) => `${m.shortfall} ${m.uom}` },
                            { header: 'Unit Cost', accessor: 'unit_cost' },
                            { header: 'Shortfall Cost', accessor: 'shortfall_cost' }
                          ],
                          filteredMaterials
                        )
                      }
                      className="h-7 px-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md text-xs font-medium inline-flex items-center gap-1"
                    >
                      <Download className="h-3 w-3" /> Export
                    </button>
                  </span>
                </div>

                <div className="bg-white rounded-lg border border-slate-200/90 shadow-xs overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50/80 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 w-10 text-center">#</th>
                        <th className="px-3.5 py-2">Material SKU & Name</th>
                        <th className="px-3.5 py-2 text-center">Required</th>
                        <th className="px-3.5 py-2 text-center">In Stock</th>
                        <th className="px-3.5 py-2 text-center">Shortfall</th>
                        <th className="px-3.5 py-2 text-right">Unit Cost</th>
                        <th className="px-3.5 py-2 text-right">Shortfall Cost</th>
                        <th className="px-3.5 py-2 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {materialsPagination.paginatedItems.map((m, idx) => (
                        <tr key={m.raw_material_id} className="hover:bg-slate-50/60">
                          <td className="px-3 py-2 text-center font-mono text-[11px] text-slate-400">
                            {materialsPagination.startIndex + idx + 1}
                          </td>
                          <td className="px-3.5 py-2">
                            <p className="font-semibold text-slate-900">{m.name}</p>
                            <span className="font-mono text-[10px] text-slate-400">{m.sku}</span>
                          </td>
                          <td className="px-3.5 py-2 text-center font-medium">{m.total_required} {m.uom}</td>
                          <td className="px-3.5 py-2 text-center text-slate-600">{m.current_stock} {m.uom}</td>
                          <td className="px-3.5 py-2 text-center">
                            {m.shortfall > 0 ? (
                              <span className="font-bold text-rose-700 bg-rose-50 px-1.5 py-0.2 rounded border border-rose-200 text-[10px]">
                                -{m.shortfall} {m.uom}
                              </span>
                            ) : (
                              <span className="text-emerald-600 font-medium text-[11px]">Sufficient</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2 text-right text-slate-600">₹{Number(m.unit_cost).toLocaleString()}</td>
                          <td className="px-3.5 py-2 text-right font-semibold text-slate-900">
                            {m.shortfall > 0 ? `₹${Number(m.shortfall_cost).toLocaleString()}` : '—'}
                          </td>
                          <td className="px-3.5 py-2 text-center">
                            {m.is_available ? (
                              <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">Available</span>
                            ) : (
                              <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">Shortage</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <Pagination
                    currentPage={materialsPagination.currentPage}
                    totalPages={materialsPagination.totalPages}
                    totalItems={materialsPagination.totalItems}
                    pageSize={materialsPagination.pageSize}
                    onPageChange={materialsPagination.setCurrentPage}
                  />
                </div>
              </div>

              {/* Shortfall action */}
              {!lookupResult.is_eligible_for_manufacturing && hasPermission(currentUser, 'inventory', 'requisition') && (
                <div className="bg-amber-50/60 border border-amber-200 rounded-lg p-3 flex flex-col sm:flex-row items-center gap-2.5">
                  <input
                    type="text"
                    placeholder="Notes or urgency remarks for Inventory team..."
                    value={requisitionRemarks}
                    onChange={(e) => setRequisitionRemarks(e.target.value)}
                    className="flex-1 p-1.5 text-xs bg-white border border-amber-200 rounded-md"
                  />
                  <button
                    onClick={() => handleRaiseRequisition(null)}
                    disabled={reqSubmitting}
                    className="h-8 px-3.5 bg-amber-600 hover:bg-amber-500 text-white rounded-md font-medium text-xs whitespace-nowrap inline-flex items-center gap-1.5"
                  >
                    <ShoppingCart className="h-3.5 w-3.5" />
                    {reqSubmitting ? 'Sending...' : 'Request Materials from Inventory Team'}
                  </button>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* SUBTAB 2: REQUISITIONS */}
      {subTab === 'requisitions' && (
        <div className="bg-white rounded-lg border border-slate-200/90 shadow-xs overflow-hidden divide-y divide-slate-100">
          {requisitions.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">No active material requisitions.</div>
          ) : (
            requisitions.map((req) => (
              <div key={req.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-slate-900 bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200">
                      {req.requisition_number}
                    </span>
                    <span className="font-semibold text-slate-900 text-xs">{req.po_number} ({req.customer_name})</span>
                    <span className="text-[10px] text-slate-400">by {req.requested_by_name || 'Production'}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Est. Shortfall Cost: ₹{Number(req.total_estimated_cost).toLocaleString()} {req.remarks ? `• ${req.remarks}` : ''}
                  </p>

                  {/* Items Breakdown badges */}
                  {req.items && req.items.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {req.items.map((it, idx) => {
                        const isSub = it.item_type === 'sub_product' || !!it.sub_product_name;
                        return (
                          <span
                            key={idx}
                            className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded border font-medium ${
                              isSub
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-slate-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${isSub ? 'bg-indigo-500' : 'bg-slate-400'}`}></span>
                            <span className="font-semibold">{isSub ? 'Sub-Product' : 'Material'}:</span>
                            {it.item_name || it.sub_product_name || it.raw_material_name} (+{it.shortfall_qty} {it.item_uom || it.uom})
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {req.status === 'pending_purchase' ? (
                    (currentUser?.role_id === 1 || ['admin', 'inventory', 'accounts'].includes(currentUser?.role_slug)) && (
                      <button
                        onClick={() => handleFulfillRequisition(req.id)}
                        className="h-7 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md text-[11px] font-medium"
                      >
                        Add Requested Stock &amp; Fulfill
                      </button>
                    )
                  ) : (
                    <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      Fulfilled in Stock
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* SUBTAB 3: WORK ORDERS */}
      {subTab === 'work_orders' && (
        <div className="bg-white rounded-lg border border-slate-200/90 shadow-xs overflow-hidden divide-y divide-slate-100">
          {workOrders.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">No work orders launched yet.</div>
          ) : (
            workOrders.map((wo) => (
              <div key={wo.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-slate-900 bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200">
                      {wo.work_order_number}
                    </span>
                    <span className="font-semibold text-slate-900 text-xs">{wo.product_name}</span>
                    {Number(wo.rework_components_count || 0) > 0 && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        {wo.rework_components_count} Rework Held
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    PO: {wo.po_number} • Target: {wo.target_quantity} {wo.uom}
                  </p>
                </div>

                {/* 5 Levels indicator */}
                <div className="flex items-center space-x-1">
                  {[1, 2, 3, 4, 5].map((lvl) => (
                    <div
                      key={lvl}
                      className={`h-5 w-5 rounded text-[10px] font-bold flex items-center justify-center ${
                        lvl < wo.current_level || wo.status === 'completed'
                          ? 'bg-emerald-600 text-white'
                          : (lvl === wo.current_level && wo.status === 'in_progress' ? 'bg-sky-500 text-white' : 'bg-slate-100 text-slate-400')
                      }`}
                    >
                      L{lvl}
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-semibold uppercase text-slate-700">
                    {wo.status?.replace('_', ' ')}
                  </span>
                  <button
                    onClick={() => onViewWorkOrder(wo.id)}
                    className="h-7 px-2.5 bg-slate-900 hover:bg-slate-800 text-slate-50 rounded-md text-[11px] font-medium flex items-center gap-1"
                  >
                    View Stages <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

    </div>
  );
}
