// client/src/views/InventoryView.jsx
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { api } from '../services/api';
import {
  Package,
  Boxes,
  Search,
  Plus,
  Edit3,
  Trash2,
  X,
  Download,
  Layers,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  BellRing
} from 'lucide-react';
import Pagination, { usePagination } from '../components/Pagination';
import { exportToCsv } from '../utils/exportCsv';
import { SubMaterialsToggleButton } from '../components/AdjacentSubMaterialsPanel';

const EMPTY_QUICK_SUB = {
  sku: '',
  name: '',
  category: 'Sub-Material',
  uom: 'Units',
  unit_price: '',
  current_stock: '0',
  reorder_level: '10',
  quantity_required: '1',
  notes: ''
};

export default function InventoryView({
  section = 'inventory_products',
  currentUser = null,
  onRefreshSummary = null
}) {
  const isProducts = section === 'inventory_products';
  const [products, setProducts] = useState([]);
  const [rawMaterials, setRawMaterials] = useState([]);
  const [pendingRequests, setPendingRequests] = useState([]);
  const [reqQtyOverrides, setReqQtyOverrides] = useState({});
  const [fulfillingReqId, setFulfillingReqId] = useState(null);
  const [reqNotice, setReqNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [productTypeFilter, setProductTypeFilter] = useState('all'); // 'all' | 'finished_good' | 'sub_assembly'
  const [stockFilter, setStockFilter] = useState('');
  const [showSubMaterialsCol, setShowSubMaterialsCol] = useState(true);

  // Quick stock addition (works for both products/sub-materials and raw materials)
  const [addingStockId, setAddingStockId] = useState(null);
  const [stockQty, setStockQty] = useState(50);

  // Create / Edit native <dialog>
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formState, setFormState] = useState({});
  const [focusSection, setFocusSection] = useState('details');
  const [modalError, setModalError] = useState('');
  const [modalNotice, setModalNotice] = useState('');

  // Inline "Create New Sub-Material" creator inside End Product modal
  const [showQuickSubForm, setShowQuickSubForm] = useState(false);
  const [quickSub, setQuickSub] = useState(EMPTY_QUICK_SUB);
  const [creatingQuickSub, setCreatingQuickSub] = useState(false);
  const [quickSubError, setQuickSubError] = useState('');
  const [showRawBom, setShowRawBom] = useState(false);

  const dialogRef = useRef(null);
  const bomSectionRef = useRef(null);

  const loadData = async () => {
    setLoading(true);
    try {
      if (isProducts) {
        const [pRes, rmRes, reqRes] = await Promise.all([
          api.getProducts(),
          api.getRawMaterials(),
          api.getRequisitions().catch(() => ({ data: [] }))
        ]);
        setProducts(pRes.data || []);
        setRawMaterials(rmRes.data || []);
        setPendingRequests((reqRes.data || []).filter((r) => r.status === 'pending_purchase'));
      } else {
        const [res, reqRes] = await Promise.all([
          api.getRawMaterials(),
          api.getRequisitions().catch(() => ({ data: [] }))
        ]);
        setRawMaterials(res.data || []);
        setPendingRequests((reqRes.data || []).filter((r) => r.status === 'pending_purchase'));
      }
    } catch (err) {
      alert('Error loading inventory data: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const canFulfillRequests =
    !currentUser ||
    currentUser.role_id === 1 ||
    ['admin', 'inventory', 'accounts'].includes(currentUser.role_slug);

  const handleFulfillRequest = async (req) => {
    if (fulfillingReqId) return;
    setReqNotice('');
    const itemQuantities = {};
    (req.items || []).forEach((it) => {
      const val = Object.prototype.hasOwnProperty.call(reqQtyOverrides, it.id)
        ? reqQtyOverrides[it.id]
        : it.shortfall_qty;
      itemQuantities[it.id] = Math.max(0, Number(val || 0));
    });

    setFulfillingReqId(req.id);
    try {
      const res = await api.fulfillRequisition(req.id, { item_quantities: itemQuantities });
      setReqNotice(res.message || `Stock added for ${req.requisition_number}.`);
      await loadData();
      if (onRefreshSummary) onRefreshSummary();
    } catch (err) {
      alert('Failed to fulfill request: ' + err.message);
    } finally {
      setFulfillingReqId(null);
    }
  };

  useEffect(() => {
    setSearchQuery('');
    setProductTypeFilter('all');
    setStockFilter('');
    setAddingStockId(null);
    setShowModal(false);
    loadData();
  }, [section]);

  // Synchronize React modal state with native <dialog> showModal() / close()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (showModal) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [showModal]);

  useEffect(() => {
    if (showModal && isProducts && focusSection === 'bom') {
      const timer = setTimeout(() => {
        bomSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [showModal, isProducts, focusSection]);

  // Reverse lookup: which End Products use each Sub-Material
  const usedInMap = useMemo(() => {
    const map = {};
    products.forEach((parent) => {
      (parent.sub_assemblies || []).forEach((sub) => {
        const subId = Number(sub.sub_product_id);
        if (!map[subId]) map[subId] = [];
        map[subId].push({
          parent_id: parent.id,
          parent_name: parent.name,
          parent_sku: parent.sku,
          quantity_required: Number(sub.quantity_required || 0),
          uom: sub.uom || 'Units'
        });
      });
    });
    return map;
  }, [products]);

  const productCounts = useMemo(() => {
    let endCount = 0;
    let subCount = 0;
    let lowSubCount = 0;
    products.forEach((p) => {
      if (p.product_type === 'sub_assembly') {
        subCount++;
        if (Number(p.current_stock || 0) <= Number(p.reorder_level || 0)) {
          lowSubCount++;
        }
      } else {
        endCount++;
      }
    });
    return { total: products.length, endCount, subCount, lowSubCount };
  }, [products]);

  const activeList = useMemo(() => {
    if (!isProducts) return rawMaterials;
    // Sort End Products first, then Sub-Materials, alphabetically within each group
    return [...products].sort((a, b) => {
      const aRank = a.product_type === 'sub_assembly' ? 1 : 0;
      const bRank = b.product_type === 'sub_assembly' ? 1 : 0;
      if (aRank !== bRank) return aRank - bRank;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
  }, [isProducts, products, rawMaterials]);

  const filtered = useMemo(() => {
    return activeList.filter((item) => {
      if (isProducts) {
        const itemType = item.product_type === 'sub_assembly' ? 'sub_assembly' : 'finished_good';
        if (productTypeFilter !== 'all' && itemType !== productTypeFilter) return false;
      } else if (stockFilter) {
        const isLow = Number(item.current_stock) <= Number(item.reorder_level);
        if (stockFilter === 'low' && !isLow) return false;
        if (stockFilter === 'ok' && isLow) return false;
      }
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const matchBasic =
        item.name?.toLowerCase().includes(q) ||
        item.sku?.toLowerCase().includes(q) ||
        item.category?.toLowerCase().includes(q) ||
        item.location?.toLowerCase().includes(q);
      if (matchBasic) return true;
      if (isProducts) {
        return (
          (item.sub_assemblies || []).some(
            (s) => s.sub_product_name?.toLowerCase().includes(q) || s.sub_product_sku?.toLowerCase().includes(q)
          ) ||
          (item.bom || []).some(
            (b) => b.raw_material_name?.toLowerCase().includes(q) || b.raw_material_sku?.toLowerCase().includes(q)
          )
        );
      }
      return false;
    });
  }, [activeList, isProducts, productTypeFilter, stockFilter, searchQuery]);

  const pagination = usePagination(filtered, 10);

  const handleAddStock = async (itemId) => {
    const qty = Number(stockQty);
    if (!qty || qty <= 0) return;
    try {
      if (isProducts) {
        await api.addProductStock(itemId, qty);
      } else {
        await api.addMaterialStock(itemId, qty);
      }
      setAddingStockId(null);
      loadData();
    } catch (err) {
      alert('Failed to add stock: ' + err.message);
    }
  };

  const resetModalMessages = () => {
    setModalError('');
    setModalNotice('');
    setQuickSubError('');
    setShowQuickSubForm(false);
    setQuickSub(EMPTY_QUICK_SUB);
  };

  const openCreateModal = (defaultProductType = 'finished_good') => {
    setEditingId(null);
    setFocusSection('details');
    setShowRawBom(false);
    resetModalMessages();
    if (isProducts) {
      const isSub = defaultProductType === 'sub_assembly';
      setFormState({
        sku: '',
        name: '',
        category: isSub ? 'Sub-Material' : 'Finished Good',
        product_type: defaultProductType,
        uom: 'Units',
        unit_price: 0,
        current_stock: 0,
        reorder_level: isSub ? 10 : 5,
        description: '',
        status: 'active',
        sub_assemblies: [],
        bom: []
      });
    } else {
      setFormState({
        sku: '',
        name: '',
        category: 'Raw Material',
        uom: 'Units',
        current_stock: 0,
        reorder_level: 10,
        unit_cost: 0,
        location: 'Main Store',
        description: '',
        status: 'active'
      });
    }
    setShowModal(true);
  };

  const openEditModal = (row, initialFocus = 'details') => {
    setEditingId(row.id);
    setFocusSection(initialFocus);
    setShowRawBom(isProducts && (row.bom || []).length > 0);
    resetModalMessages();
    if (isProducts) {
      setFormState({
        ...row,
        product_type: row.product_type || 'finished_good',
        current_stock: row.current_stock ?? 0,
        reorder_level: row.reorder_level ?? 5,
        sub_assemblies: (row.sub_assemblies || []).map((s) => ({
          sub_product_id: String(s.sub_product_id),
          quantity_required: s.quantity_required ?? 1,
          notes: s.notes || ''
        })),
        bom: (row.bom || []).map((b) => ({
          raw_material_id: String(b.raw_material_id),
          quantity_required: b.quantity_required ?? 1
        }))
      });
    } else {
      setFormState({ ...row });
    }
    setShowModal(true);
  };

  const closeModal = () => {
    setShowModal(false);
  };

  const addSubAssemblyRow = () => {
    setModalError('');
    setFormState((prev) => ({
      ...prev,
      sub_assemblies: [...(prev.sub_assemblies || []), { sub_product_id: '', quantity_required: 1, notes: '' }]
    }));
  };

  const updateSubAssemblyRow = (idx, patch) => {
    setModalError('');
    setFormState((prev) => ({
      ...prev,
      sub_assemblies: (prev.sub_assemblies || []).map((row, i) => (i === idx ? { ...row, ...patch } : row))
    }));
  };

  const removeSubAssemblyRow = (idx) => {
    setFormState((prev) => ({
      ...prev,
      sub_assemblies: (prev.sub_assemblies || []).filter((_, i) => i !== idx)
    }));
  };

  const addBomRow = () => {
    setModalError('');
    setShowRawBom(true);
    setFormState((prev) => ({
      ...prev,
      bom: [...(prev.bom || []), { raw_material_id: '', quantity_required: 1 }]
    }));
  };

  const updateBomRow = (idx, patch) => {
    setModalError('');
    setFormState((prev) => ({
      ...prev,
      bom: (prev.bom || []).map((row, i) => (i === idx ? { ...row, ...patch } : row))
    }));
  };

  const removeBomRow = (idx) => {
    setFormState((prev) => ({
      ...prev,
      bom: (prev.bom || []).filter((_, i) => i !== idx)
    }));
  };

  const handleQuickCreateSubMaterial = async () => {
    setQuickSubError('');
    setModalNotice('');

    const sku = quickSub.sku.trim();
    const name = quickSub.name.trim();
    const qtyRequired = Number(quickSub.quantity_required || 0);
    const unitPrice = Number(quickSub.unit_price || 0);
    const initialStock = Number(quickSub.current_stock || 0);
    const reorderLevel = Number(quickSub.reorder_level || 10);

    if (!sku || !name) {
      setQuickSubError('Sub-Material SKU and Name are required.');
      return;
    }
    if (qtyRequired <= 0) {
      setQuickSubError('Quantity required per End Product must be greater than 0.');
      return;
    }
    if (unitPrice < 0 || initialStock < 0) {
      setQuickSubError('Unit Price and Initial Stock cannot be negative.');
      return;
    }

    setCreatingQuickSub(true);
    try {
      const res = await api.createProduct({
        sku,
        name,
        category: quickSub.category.trim() || 'Sub-Material',
        product_type: 'sub_assembly',
        uom: quickSub.uom.trim() || 'Units',
        unit_price: unitPrice,
        current_stock: initialStock,
        reorder_level: reorderLevel,
        description: quickSub.notes.trim() || null,
        status: 'active',
        sub_assemblies: [],
        bom: []
      });

      const createdId = res.data?.id;
      const pRes = await api.getProducts();
      setProducts(pRes.data || []);

      if (createdId) {
        setFormState((prev) => {
          const existingRows = prev.sub_assemblies || [];
          // Replace an empty placeholder row if one exists, otherwise append
          const emptyIdx = existingRows.findIndex((r) => !r.sub_product_id);
          const newEntry = {
            sub_product_id: String(createdId),
            quantity_required: qtyRequired,
            notes: quickSub.notes.trim()
          };
          const nextRows =
            emptyIdx !== -1
              ? existingRows.map((r, i) => (i === emptyIdx ? newEntry : r))
              : [...existingRows, newEntry];
          return { ...prev, sub_assemblies: nextRows };
        });
      }

      setQuickSub(EMPTY_QUICK_SUB);
      setShowQuickSubForm(false);
      setModalNotice(`Created "${name}" (${sku}) in Product Inventory and attached it to this product.`);
    } catch (err) {
      setQuickSubError(err.message || 'Failed to create sub-material.');
    } finally {
      setCreatingQuickSub(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setModalError('');

    if (isProducts) {
      if (!String(formState.sku || '').trim() || !String(formState.name || '').trim()) {
        setModalError('Product SKU and Name are required.');
        return;
      }
      const subRows = formState.sub_assemblies || [];
      const bomRows = formState.bom || [];
      const invalidSub = subRows.some((s) => !s.sub_product_id || Number(s.quantity_required) <= 0);
      if (invalidSub) {
        setModalError('Please select a Sub-Material and enter a quantity greater than 0 for every sub-material row (or remove empty rows).');
        return;
      }
      const invalidBom = bomRows.some((b) => !b.raw_material_id || Number(b.quantity_required) <= 0);
      if (invalidBom) {
        setModalError('Please select a Raw Material and enter a quantity greater than 0 for every raw material row (or remove empty rows).');
        return;
      }
    }

    setSaving(true);
    try {
      if (isProducts) {
        const isSubMaterial = formState.product_type === 'sub_assembly';
        const payload = {
          sku: String(formState.sku || '').trim(),
          name: String(formState.name || '').trim(),
          category: formState.category || (isSubMaterial ? 'Sub-Material' : 'Finished Good'),
          product_type: isSubMaterial ? 'sub_assembly' : 'finished_good',
          uom: formState.uom || 'Units',
          unit_price: Number(formState.unit_price || 0),
          current_stock: Number(formState.current_stock || 0),
          reorder_level: Number(formState.reorder_level ?? 5),
          description: formState.description || null,
          status: formState.status || 'active',
          sub_assemblies: isSubMaterial
            ? []
            : (formState.sub_assemblies || []).map((s) => ({
                sub_product_id: Number(s.sub_product_id),
                quantity_required: Number(s.quantity_required),
                notes: s.notes || ''
              })),
          bom: (formState.bom || []).map((b) => ({
            raw_material_id: Number(b.raw_material_id),
            quantity_required: Number(b.quantity_required)
          }))
        };
        if (editingId) await api.updateProduct(editingId, payload);
        else await api.createProduct(payload);
      } else {
        if (editingId) await api.updateRawMaterial(editingId, formState);
        else await api.createRawMaterial(formState);
      }
      setShowModal(false);
      loadData();
    } catch (err) {
      setModalError('Save failed: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this record?')) return;
    try {
      if (isProducts) await api.deleteProduct(id);
      else await api.deleteRawMaterial(id);
      loadData();
    } catch (err) {
      alert('Delete failed: ' + err.message);
    }
  };

  const isEditingSubMaterial = formState.product_type === 'sub_assembly';

  return (
    <div className="space-y-3.5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-lg border border-slate-200/90 shadow-xs">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            {isProducts ? <Package className="h-4 w-4 text-slate-700" /> : <Boxes className="h-4 w-4 text-slate-700" />}
            <h1 id="inventory-table-heading" className="text-base font-semibold text-slate-900 tracking-tight">
              {isProducts ? 'Inventory: End Products & Sub-Materials' : 'Inventory: Raw Materials & Stock'}
            </h1>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
              Inventory
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {isProducts
              ? 'Manage final manufactured products and every sub-material required to build them. Missing sub-materials can be created inline.'
              : 'Warehouse raw material inventory, reorder thresholds, and quick stock replenishment.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isProducts ? (
            <>
              <button
                type="button"
                onClick={() => openCreateModal('sub_assembly')}
                className="h-8 px-3 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-md font-medium text-xs shadow-xs flex items-center gap-1.5"
              >
                <Plus className="h-3.5 w-3.5" /> Add Sub-Material
              </button>
              <button
                type="button"
                onClick={() => openCreateModal('finished_good')}
                className="h-8 px-3 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium text-xs shadow-xs flex items-center gap-1.5"
              >
                <Plus className="h-3.5 w-3.5" /> Add End Product
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => openCreateModal()}
              className="h-8 px-3 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium text-xs shadow-xs flex items-center gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" /> Add Raw Material
            </button>
          )}
        </div>
      </div>

      {/* Pending Material Requests from Production / MRP */}
      {reqNotice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{reqNotice}</span>
          </span>
          <button
            type="button"
            onClick={() => setReqNotice('')}
            className="text-emerald-700 hover:text-emerald-900 font-semibold text-[11px]"
          >
            Dismiss
          </button>
        </div>
      )}

      {pendingRequests.length > 0 && (
        <div className="bg-amber-50/70 rounded-lg border border-amber-200 shadow-xs overflow-hidden">
          <div className="px-3.5 py-2.5 bg-amber-100/70 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-amber-700" />
              <h2 className="text-xs font-bold text-amber-950">
                Material Requests from Production / MRP ({pendingRequests.length} Pending)
              </h2>
            </div>
            <span className="text-[11px] text-amber-800">
              Review requested shortfalls below and click <strong>Add Requested Stock &amp; Fulfill</strong> to update inventory.
            </span>
          </div>

          <div className="divide-y divide-amber-200/80 bg-white">
            {pendingRequests.map((req) => (
              <div key={req.id} className="p-3.5 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-bold text-amber-900 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                      {req.requisition_number}
                    </span>
                    <span className="text-xs font-semibold text-slate-900">
                      {req.po_number} &bull; {req.customer_name}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Requested by {req.requested_by_name || 'Production'}
                    </span>
                  </div>

                  {canFulfillRequests && (
                    <button
                      type="button"
                      disabled={fulfillingReqId === req.id}
                      onClick={() => handleFulfillRequest(req)}
                      className="h-8 px-3.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {fulfillingReqId === req.id ? 'Adding Stock...' : 'Add Requested Stock & Fulfill'}
                    </button>
                  )}
                </div>

                {req.remarks && (
                  <p className="text-[11px] text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded border border-slate-200">
                    Note: {req.remarks}
                  </p>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                  {(req.items || []).map((it) => {
                    const isSub = it.item_type === 'sub_product' || Boolean(it.sub_product_name);
                    const addVal = Object.prototype.hasOwnProperty.call(reqQtyOverrides, it.id)
                      ? reqQtyOverrides[it.id]
                      : it.shortfall_qty;
                    const currStock = Number(it.current_stock ?? it.available_qty ?? 0);
                    const nextStock = currStock + Math.max(0, Number(addVal || 0));
                    const uom = it.item_uom || it.uom || 'Units';

                    return (
                      <div
                        key={it.id}
                        className={`p-2.5 rounded-md border text-xs flex flex-col justify-between gap-2 ${
                          isSub
                            ? 'bg-indigo-50/40 border-indigo-200'
                            : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${
                                isSub
                                  ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                                  : 'bg-slate-200 text-slate-800 border-slate-300'
                              }`}
                            >
                              {isSub ? 'Sub-Material' : 'Raw Material'}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {it.item_sku || it.sub_product_sku || it.raw_material_sku}
                            </span>
                          </div>
                          <p className="font-semibold text-slate-900 mt-1 leading-snug">
                            {it.item_name || it.sub_product_name || it.raw_material_name}
                          </p>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            Current Stock: <strong className="text-slate-800">{currStock} {uom}</strong>
                            {' · '}Needed: <strong className="text-slate-800">{it.required_qty} {uom}</strong>
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70">
                          <label className="text-[10px] font-semibold text-slate-700 flex items-center gap-1">
                            <span>Add Qty:</span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={addVal}
                              onChange={(e) =>
                                setReqQtyOverrides((prev) => ({
                                  ...prev,
                                  [it.id]: e.target.value
                                }))
                              }
                              className="w-16 px-1.5 py-0.5 border border-slate-300 rounded text-xs text-center font-bold bg-white"
                            />
                            <span className="text-slate-500 font-normal">{uom}</span>
                          </label>
                          <span className="text-[10px] font-semibold text-emerald-700">
                            New: {nextStock.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Product Inventory Filter Tabs & Search */}
      <search className="bg-white p-2.5 rounded-lg border border-slate-200/90 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          {isProducts && (
            <div className="inline-flex bg-slate-100 p-0.5 rounded-md border border-slate-200 text-xs" role="group" aria-label="Filter product type">
              <button
                type="button"
                onClick={() => setProductTypeFilter('all')}
                aria-pressed={productTypeFilter === 'all'}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  productTypeFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({productCounts.total})
              </button>
              <button
                type="button"
                onClick={() => setProductTypeFilter('finished_good')}
                aria-pressed={productTypeFilter === 'finished_good'}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  productTypeFilter === 'finished_good' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                End Products ({productCounts.endCount})
              </button>
              <button
                type="button"
                onClick={() => setProductTypeFilter('sub_assembly')}
                aria-pressed={productTypeFilter === 'sub_assembly'}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  productTypeFilter === 'sub_assembly' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sub-Materials ({productCounts.subCount})
              </button>
            </div>
          )}

          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <label htmlFor="inventory-search-input" className="sr-only">
              Search inventory
            </label>
            <input
              id="inventory-search-input"
              type="search"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={
                isProducts
                  ? 'Search SKU, end product, or sub-material...'
                  : 'Search SKU, material name, location...'
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-md focus:ring-1 focus:ring-slate-900"
            />
          </div>

          {!isProducts && (
            <select
              aria-label="Filter by stock level"
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value)}
              className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">All Stock Levels</option>
              <option value="low">Low Stock (&le; Reorder)</option>
              <option value="ok">Healthy Stock</option>
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isProducts && productCounts.lowSubCount > 0 && (
            <span className="text-[11px] font-medium px-2 py-1 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
              {productCounts.lowSubCount} Sub-Material{productCounts.lowSubCount === 1 ? '' : 's'} Low/Out of Stock
            </span>
          )}
          {isProducts && (
            <SubMaterialsToggleButton
              show={showSubMaterialsCol}
              onToggle={() => setShowSubMaterialsCol((v) => !v)}
              count={productCounts.subCount}
            />
          )}
          <button
            type="button"
            onClick={() =>
              isProducts
                ? exportToCsv(
                    'inventory_products',
                    [
                      { header: 'SKU', accessor: 'sku' },
                      { header: 'Name', accessor: 'name' },
                      { header: 'Type', accessor: (p) => (p.product_type === 'sub_assembly' ? 'Sub-Material' : 'End Product') },
                      { header: 'Category', accessor: 'category' },
                      {
                        header: 'Required Sub-Materials',
                        accessor: (p) =>
                          (p.sub_assemblies || [])
                            .map((s) => `${s.sub_product_name} (${s.quantity_required} ${s.uom})`)
                            .join('; ')
                      },
                      { header: 'Current Stock', accessor: 'current_stock' },
                      { header: 'Unit Price', accessor: 'unit_price' },
                      { header: 'UOM', accessor: 'uom' }
                    ],
                    filtered
                  )
                : exportToCsv(
                    'inventory_raw_materials',
                    [
                      { header: 'SKU', accessor: 'sku' },
                      { header: 'Material Name', accessor: 'name' },
                      { header: 'Location', accessor: 'location' },
                      { header: 'Current Stock', accessor: 'current_stock' },
                      { header: 'Reorder Level', accessor: 'reorder_level' },
                      { header: 'UOM', accessor: 'uom' },
                      { header: 'Unit Cost', accessor: 'unit_cost' }
                    ],
                    filtered
                  )
            }
            title="Export filtered inventory"
            className="h-8 px-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md text-xs font-medium inline-flex items-center gap-1 shadow-xs"
          >
            <Download className="h-3.5 w-3.5" /> Export
          </button>
        </div>
      </search>

      {/* Table */}
      <div className="bg-white rounded-lg border border-slate-200/90 shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading inventory...</div>
        ) : pagination.totalItems === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">No records found.</div>
        ) : (
          <>
            <div className="px-3.5 py-2 bg-slate-50/60 border-b border-slate-200/80 flex items-center justify-between text-[11px] text-slate-500">
              <span>
                Total Records: <strong className="text-slate-800">{pagination.totalItems}</strong>
              </span>
              <span>
                Page {pagination.currentPage} of {pagination.totalPages}
              </span>
            </div>

            {isProducts ? (
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="inventory-table-heading"
                className="overflow-x-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
              >
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/80 text-slate-600 font-semibold border-b border-slate-200/80">
                    <tr>
                      <th scope="col" className="px-3 py-2.5 w-10 text-center">#</th>
                      <th scope="col" className="px-3.5 py-2.5">SKU &amp; Product Name</th>
                      <th scope="col" className="px-3.5 py-2.5">Category</th>
                      {showSubMaterialsCol && (
                        <th scope="col" className="px-3.5 py-2.5 min-w-[300px]">Required Sub-Materials (1, 2, 3...) / Usage</th>
                      )}
                      <th scope="col" className="px-3.5 py-2.5 text-center">Stock</th>
                      <th scope="col" className="px-3.5 py-2.5 text-right">Unit Price</th>
                      <th scope="col" className="px-3.5 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagination.paginatedItems.map((p, idx) => {
                      const isSub = p.product_type === 'sub_assembly';
                      const subs = p.sub_assemblies || [];
                      const boms = p.bom || [];
                      const subMaterialUnitCost = subs.reduce(
                        (sum, s) => sum + Number(s.quantity_required || 0) * Number(s.unit_cost || 0),
                        0
                      );
                      const usedInParents = usedInMap[Number(p.id)] || [];
                      const isLowStock = isSub && Number(p.current_stock || 0) <= Number(p.reorder_level || 0);

                      return (
                        <tr key={p.id} className="hover:bg-slate-50/60 align-top">
                          <td className="px-3 py-2.5 text-center font-mono text-[11px] text-slate-400">
                            {pagination.startIndex + idx + 1}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] font-semibold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                {p.sku}
                              </span>
                              {isSub ? (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                  Sub-Material
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  End Product
                                </span>
                              )}
                            </div>
                            <p className="font-semibold text-slate-900 mt-1">{p.name}</p>
                            {p.description && (
                              <p className="text-[10px] text-slate-500 mt-0.5 line-clamp-1">{p.description}</p>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <span className="text-[10px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded font-medium">
                              {p.category || (isSub ? 'Sub-Material' : 'Finished Good')}
                            </span>
                          </td>
                          {showSubMaterialsCol && (
                          <td className="px-3.5 py-2.5">
                            {isSub ? (
                              <div className="space-y-1">
                                {usedInParents.length > 0 ? (
                                  <div className="space-y-1">
                                    <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                                      Used in {usedInParents.length} End Product{usedInParents.length === 1 ? '' : 's'}:
                                    </span>
                                    <div className="flex flex-wrap gap-1">
                                      {usedInParents.map((parent) => (
                                        <span
                                          key={parent.parent_id}
                                          className="inline-flex items-center gap-1 text-[10px] bg-emerald-50/70 text-emerald-800 border border-emerald-200/80 px-2 py-0.5 rounded"
                                        >
                                          <span className="font-semibold">{parent.parent_name}</span>
                                          <span className="font-mono text-[9px] text-emerald-700">
                                            ({parent.quantity_required} {parent.uom}/unit)
                                          </span>
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-400">
                                    Present in Product Inventory (not yet linked to an End Product)
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                {subs.length > 0 ? (
                                  <div className="rounded-md border border-indigo-100 bg-indigo-50/35 divide-y divide-indigo-100/70">
                                    {subs.map((s, sIdx) => {
                                      const stock = Number(s.current_stock || 0);
                                      const req = Number(s.quantity_required || 0);
                                      const hasStock = stock >= req && stock > 0;
                                      return (
                                        <div
                                          key={s.id || s.sub_product_id}
                                          className="px-2 py-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px]"
                                        >
                                          <div className="min-w-0">
                                            <span className="font-mono font-semibold text-indigo-600 mr-1">{sIdx + 1})</span>
                                            <span className="font-semibold text-slate-900">{s.sub_product_name}</span>{' '}
                                            <span className="font-mono text-[9px] text-indigo-600">{s.sub_product_sku}</span>
                                          </div>
                                          <div className="flex items-center gap-2 shrink-0">
                                            <span className="font-mono font-semibold text-slate-800">
                                              {req} {s.uom}
                                            </span>
                                            <span className="text-slate-600">
                                              ₹{Number(s.unit_cost || 0).toLocaleString()}
                                            </span>
                                            <span
                                              className={`px-1.5 py-0.2 rounded font-medium border ${
                                                hasStock
                                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                                              }`}
                                            >
                                              Stock: {stock}
                                            </span>
                                          </div>
                                        </div>
                                      );
                                    })}
                                    <div className="px-2 py-1 bg-indigo-50/80 flex items-center justify-between text-[10px] font-semibold text-indigo-900">
                                      <span>{subs.length} Sub-Material{subs.length === 1 ? '' : 's'} / Unit</span>
                                      <span>Est. ₹{subMaterialUnitCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded inline-block">
                                    No sub-materials assigned yet
                                  </span>
                                )}

                                {boms.length > 0 && (
                                  <div className="text-[10px] text-slate-600 bg-slate-50 px-2 py-1 rounded border border-slate-200">
                                    <span className="font-semibold">Raw Materials ({boms.length}):</span>{' '}
                                    {boms.map((b) => `${b.raw_material_name} (${b.quantity_required} ${b.uom})`).join(', ')}
                                  </div>
                                )}

                                <div>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(p, 'bom')}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border border-slate-200 bg-white hover:bg-slate-900 hover:text-white hover:border-slate-900 text-slate-700 transition-colors"
                                  >
                                    <Plus className="h-3 w-3" />
                                    {subs.length > 0 ? 'Manage Sub-Materials' : 'Add Sub-Materials'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </td>
                          )}
                          <td className="px-3.5 py-2.5 text-center whitespace-nowrap">
                            <div className="flex flex-col items-center gap-1">
                              <span
                                className={`font-bold ${
                                  isLowStock ? 'text-rose-600' : 'text-slate-900'
                                }`}
                              >
                                {Number(p.current_stock || 0)} {p.uom}
                              </span>
                              {addingStockId === p.id ? (
                                <div className="flex items-center justify-center gap-1">
                                  <input
                                    type="number"
                                    min="1"
                                    aria-label={`Quantity to add for ${p.name}`}
                                    value={stockQty}
                                    onChange={(e) => setStockQty(e.target.value)}
                                    className="w-14 p-0.5 text-center border border-slate-300 rounded text-[11px]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleAddStock(p.id)}
                                    className="h-6 px-1.5 bg-slate-900 text-white rounded text-[10px] font-medium"
                                  >
                                    Add
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setAddingStockId(null)}
                                    className="h-6 px-1.5 border border-slate-200 rounded text-[10px]"
                                  >
                                    X
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAddingStockId(p.id);
                                    setStockQty(20);
                                  }}
                                  className="h-6 px-2 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded text-[10px] font-medium"
                                >
                                  + Stock
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                            ₹{Number(p.unit_price).toLocaleString()} / {p.uom}
                          </td>
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1">
                            {!isSub && (
                              <button
                                type="button"
                                onClick={() => openEditModal(p, 'bom')}
                                className="p-1 text-indigo-600 hover:text-indigo-900 rounded hover:bg-indigo-50"
                                title="Manage Sub-Materials"
                                aria-label={`Manage sub-materials for ${p.name}`}
                              >
                                <Layers className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditModal(p, 'details')}
                              className="p-1 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
                              title="Edit Product"
                              aria-label={`Edit ${p.name}`}
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(p.id)}
                              className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50"
                              title="Delete"
                              aria-label={`Delete ${p.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="inventory-table-heading"
                className="overflow-x-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
              >
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/80 text-slate-600 font-semibold border-b border-slate-200/80">
                    <tr>
                      <th scope="col" className="px-3 py-2.5 w-10 text-center">#</th>
                      <th scope="col" className="px-3.5 py-2.5">Material SKU &amp; Name</th>
                      <th scope="col" className="px-3.5 py-2.5">Location</th>
                      <th scope="col" className="px-3.5 py-2.5 text-center">Current Stock</th>
                      <th scope="col" className="px-3.5 py-2.5 text-center">Reorder Lvl</th>
                      <th scope="col" className="px-3.5 py-2.5 text-right">Unit Cost</th>
                      <th scope="col" className="px-3.5 py-2.5 text-right">Quick Add</th>
                      <th scope="col" className="px-3.5 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagination.paginatedItems.map((rm, idx) => (
                      <tr key={rm.id} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5 text-center font-mono text-[11px] text-slate-400">
                          {pagination.startIndex + idx + 1}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <p className="font-semibold text-slate-900">{rm.name}</p>
                          <span className="font-mono text-[10px] text-slate-400">{rm.sku}</span>
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-600 text-[11px]">{rm.location}</td>
                        <td className="px-3.5 py-2.5 text-center font-bold">
                          <span className={Number(rm.current_stock) <= Number(rm.reorder_level) ? 'text-rose-600' : 'text-slate-900'}>
                            {rm.current_stock} {rm.uom}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 text-center text-slate-400 text-[11px]">
                          {rm.reorder_level} {rm.uom}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-medium text-slate-700">
                          ₹{Number(rm.unit_cost).toLocaleString()}
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          {addingStockId === rm.id ? (
                            <div className="flex items-center justify-end gap-1">
                              <input
                                type="number"
                                min="1"
                                aria-label={`Quantity to add for ${rm.name}`}
                                value={stockQty}
                                onChange={(e) => setStockQty(e.target.value)}
                                className="w-14 p-0.5 text-center border rounded text-xs"
                              />
                              <button type="button" onClick={() => handleAddStock(rm.id)} className="h-6 px-1.5 bg-slate-900 text-white rounded text-[10px]">
                                Add
                              </button>
                              <button type="button" onClick={() => setAddingStockId(null)} className="h-6 px-1.5 border rounded text-[10px]">
                                X
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setAddingStockId(rm.id);
                                setStockQty(50);
                              }}
                              className="h-6 px-2 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded text-[10px] font-medium"
                            >
                              + Stock
                            </button>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1">
                          <button type="button" onClick={() => openEditModal(rm)} className="p-1 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100" title="Edit">
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" onClick={() => handleDelete(rm.id)} className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50" title="Delete">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {!loading && (
          <Pagination
            currentPage={pagination.currentPage}
            totalPages={pagination.totalPages}
            totalItems={pagination.totalItems}
            pageSize={pagination.pageSize}
            onPageChange={pagination.setCurrentPage}
          />
        )}
      </div>

      {/* CREATE / EDIT NATIVE <dialog> */}
      <dialog
        ref={dialogRef}
        aria-labelledby="inventory-modal-title"
        onCancel={(e) => {
          e.preventDefault();
          closeModal();
        }}
        onClose={() => setShowModal(false)}
        className={`erp-dialog w-full ${isProducts ? 'max-w-4xl' : 'max-w-md'} m-auto p-3`}
      >
        {showModal && (
          <div className="bg-white rounded-xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 bg-slate-50/70 shrink-0">
              <div>
                <h2 id="inventory-modal-title" className="text-sm font-semibold text-slate-900">
                  {editingId ? 'Edit' : 'Add'}{' '}
                  {isProducts
                    ? isEditingSubMaterial
                      ? 'Sub-Material (Product Inventory)'
                      : 'End Product & Required Sub-Materials'
                    : 'Raw Material'}
                </h2>
                {isProducts && (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isEditingSubMaterial
                      ? 'Stored in Product Inventory so End Products can select and consume it.'
                      : 'Define product details and every sub-material needed to build 1 unit.'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close modal"
                className="text-slate-400 hover:text-slate-600 p-1 rounded hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form method="POST" onSubmit={handleSave} className="flex flex-col flex-1 overflow-hidden text-xs">
              <div className="p-4 space-y-4 overflow-y-auto flex-1">
                {/* Live feedback banner */}
                <div aria-live="polite" className="space-y-2">
                  {modalError && (
                    <div role="alert" className="p-2.5 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>{modalError}</span>
                    </div>
                  )}
                  {modalNotice && (
                    <div className="p-2.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>{modalNotice}</span>
                    </div>
                  )}
                </div>

                {isProducts ? (
                  <>
                    {/* Product Role Radio Selection */}
                    <fieldset className="space-y-1.5">
                      <legend className="text-[11px] font-semibold text-slate-700">Product Role in Inventory *</legend>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <label
                          htmlFor="role-finished-good"
                          className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                            !isEditingSubMaterial
                              ? 'border-emerald-500 bg-emerald-50/40 ring-1 ring-emerald-200'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <input
                            id="role-finished-good"
                            type="radio"
                            name="product_type"
                            value="finished_good"
                            checked={!isEditingSubMaterial}
                            onChange={() =>
                              setFormState((prev) => ({
                                ...prev,
                                product_type: 'finished_good',
                                category: prev.category === 'Sub-Material' ? 'Finished Good' : prev.category
                              }))
                            }
                            className="mt-0.5 accent-emerald-600"
                          />
                          <div>
                            <span className="font-semibold text-slate-900 block">End Product (Finished Good)</span>
                            <span className="text-[10px] text-slate-500">
                              Selected while creating POs &amp; tracked across the 5-Level QC check.
                            </span>
                          </div>
                        </label>

                        <label
                          htmlFor="role-sub-assembly"
                          className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                            isEditingSubMaterial
                              ? 'border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-200'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <input
                            id="role-sub-assembly"
                            type="radio"
                            name="product_type"
                            value="sub_assembly"
                            checked={isEditingSubMaterial}
                            onChange={() =>
                              setFormState((prev) => ({
                                ...prev,
                                product_type: 'sub_assembly',
                                category: prev.category === 'Finished Good' ? 'Sub-Material' : prev.category
                              }))
                            }
                            className="mt-0.5 accent-indigo-600"
                          />
                          <div>
                            <span className="font-semibold text-slate-900 block">Sub-Material (Component)</span>
                            <span className="text-[10px] text-slate-500">
                              Component item stocked in Product Inventory and used inside End Products.
                            </span>
                          </div>
                        </label>
                      </div>
                    </fieldset>

                    {/* Basic Product Info */}
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                        <div>
                          <label htmlFor="prod-sku" className="block font-medium text-slate-700 mb-1">
                            SKU <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id="prod-sku"
                            name="sku"
                            required
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            value={formState.sku || ''}
                            onChange={(e) => setFormState({ ...formState, sku: e.target.value })}
                            placeholder={isEditingSubMaterial ? 'e.g. SUB-BOLT-01' : 'e.g. FG-MTR-5001'}
                            className="w-full p-2 border border-slate-200 rounded-md font-mono"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label htmlFor="prod-name" className="block font-medium text-slate-700 mb-1">
                            {isEditingSubMaterial ? 'Sub-Material Name' : 'End Product Name'} <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id="prod-name"
                            name="name"
                            required
                            value={formState.name || ''}
                            onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                            placeholder={isEditingSubMaterial ? 'e.g. Precision Servo Controller PCB' : 'e.g. Automated CNC Spindle Unit'}
                            className="w-full p-2 border border-slate-200 rounded-md"
                          />
                        </div>
                        <div>
                          <label htmlFor="prod-category" className="block font-medium text-slate-700 mb-1">
                            Category
                          </label>
                          <input
                            id="prod-category"
                            name="category"
                            value={formState.category || ''}
                            onChange={(e) => setFormState({ ...formState, category: e.target.value })}
                            className="w-full p-2 border border-slate-200 rounded-md"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div>
                          <label htmlFor="prod-price" className="block font-medium text-slate-700 mb-1">
                            Unit Price (₹) <span className="text-rose-600">*</span>
                          </label>
                          <input
                            id="prod-price"
                            name="unit_price"
                            type="number"
                            step="0.01"
                            min="0"
                            required
                            value={formState.unit_price ?? 0}
                            onChange={(e) => setFormState({ ...formState, unit_price: e.target.value })}
                            className="w-full p-2 border border-slate-200 rounded-md"
                          />
                        </div>
                        <div>
                          <label htmlFor="prod-uom" className="block font-medium text-slate-700 mb-1">
                            UOM
                          </label>
                          <input
                            id="prod-uom"
                            name="uom"
                            value={formState.uom || 'Units'}
                            onChange={(e) => setFormState({ ...formState, uom: e.target.value })}
                            className="w-full p-2 border border-slate-200 rounded-md"
                          />
                        </div>
                        <div>
                          <label htmlFor="prod-stock" className="block font-medium text-slate-700 mb-1">
                            Current Stock
                          </label>
                          <input
                            id="prod-stock"
                            name="current_stock"
                            type="number"
                            step="0.01"
                            min="0"
                            value={formState.current_stock ?? 0}
                            onChange={(e) => setFormState({ ...formState, current_stock: e.target.value })}
                            className="w-full p-2 border border-slate-200 rounded-md"
                          />
                        </div>
                        <div>
                          <label htmlFor="prod-reorder" className="block font-medium text-slate-700 mb-1">
                            Reorder Level
                          </label>
                          <input
                            id="prod-reorder"
                            name="reorder_level"
                            type="number"
                            step="0.01"
                            min="0"
                            value={formState.reorder_level ?? 5}
                            onChange={(e) => setFormState({ ...formState, reorder_level: e.target.value })}
                            className="w-full p-2 border border-slate-200 rounded-md"
                          />
                        </div>
                      </div>
                    </div>

                    {/* REQUIRED SUB-MATERIALS BUILDER (FOR END PRODUCTS) */}
                    {!isEditingSubMaterial && (
                      <div
                        ref={bomSectionRef}
                        className={`space-y-3 pt-3 border-t border-slate-200 ${
                          focusSection === 'bom' ? 'ring-1 ring-indigo-200 rounded-lg p-3 bg-slate-50/40' : ''
                        }`}
                      >
                        <div className="rounded-lg border border-indigo-200/90 bg-indigo-50/30 p-3 space-y-3">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <h2 className="font-semibold text-indigo-950 text-xs flex items-center gap-1.5">
                                <Layers className="h-3.5 w-3.5 text-indigo-600" />
                                Required Sub-Materials ({(formState.sub_assemblies || []).length})
                              </h2>
                              <p className="text-[10px] text-indigo-800/80">
                                Every sub-material needed to manufacture 1 unit of this End Product. Must exist in Product Inventory — select existing or create a new one below.
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={addSubAssemblyRow}
                                className="h-7 px-2.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-md text-[11px] font-medium inline-flex items-center gap-1"
                              >
                                <Plus className="h-3 w-3" /> Select Existing
                              </button>
                              <button
                                type="button"
                                aria-expanded={showQuickSubForm}
                                aria-controls="quick-create-submaterial-panel"
                                onClick={() => {
                                  setQuickSubError('');
                                  setShowQuickSubForm((v) => !v);
                                }}
                                className="h-7 px-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md text-[11px] font-medium inline-flex items-center gap-1"
                              >
                                <Sparkles className="h-3 w-3" />
                                {showQuickSubForm ? 'Hide Creator' : 'Create New Sub-Material'}
                              </button>
                            </div>
                          </div>

                          {/* INLINE CREATE NEW SUB-MATERIAL PANEL */}
                          {showQuickSubForm && (
                            <fieldset
                              id="quick-create-submaterial-panel"
                              className="bg-white rounded-lg border-2 border-indigo-300 p-3 space-y-2.5 shadow-xs"
                            >
                              <legend className="px-1.5 text-[11px] font-semibold text-indigo-900">
                                Create New Sub-Material in Product Inventory &amp; Attach
                              </legend>

                              {quickSubError && (
                                <div role="alert" className="p-2 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[11px]">
                                  {quickSubError}
                                </div>
                              )}

                              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                                <div>
                                  <label htmlFor="qsub-sku" className="block text-[11px] font-medium text-slate-700 mb-0.5">
                                    SKU <span className="text-rose-600">*</span>
                                  </label>
                                  <input
                                    id="qsub-sku"
                                    type="text"
                                    autoCorrect="off"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    placeholder="e.g. SUB-MTR-09"
                                    value={quickSub.sku}
                                    onChange={(e) => setQuickSub({ ...quickSub, sku: e.target.value })}
                                    className="w-full p-1.5 border border-slate-200 rounded font-mono text-[11px]"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label htmlFor="qsub-name" className="block text-[11px] font-medium text-slate-700 mb-0.5">
                                    Sub-Material Name <span className="text-rose-600">*</span>
                                  </label>
                                  <input
                                    id="qsub-name"
                                    type="text"
                                    placeholder="e.g. Brushless Cooling Fan 24V"
                                    value={quickSub.name}
                                    onChange={(e) => setQuickSub({ ...quickSub, name: e.target.value })}
                                    className="w-full p-1.5 border border-slate-200 rounded text-[11px]"
                                  />
                                </div>
                                <div>
                                  <label htmlFor="qsub-category" className="block text-[11px] font-medium text-slate-700 mb-0.5">
                                    Category
                                  </label>
                                  <input
                                    id="qsub-category"
                                    type="text"
                                    value={quickSub.category}
                                    onChange={(e) => setQuickSub({ ...quickSub, category: e.target.value })}
                                    className="w-full p-1.5 border border-slate-200 rounded text-[11px]"
                                  />
                                </div>
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                                <div>
                                  <label htmlFor="qsub-price" className="block text-[11px] font-medium text-slate-700 mb-0.5">
                                    Unit Price (₹)
                                  </label>
                                  <input
                                    id="qsub-price"
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    placeholder="0.00"
                                    value={quickSub.unit_price}
                                    onChange={(e) => setQuickSub({ ...quickSub, unit_price: e.target.value })}
                                    className="w-full p-1.5 border border-slate-200 rounded text-[11px]"
                                  />
                                </div>
                                <div>
                                  <label htmlFor="qsub-stock" className="block text-[11px] font-medium text-slate-700 mb-0.5">
                                    Initial Stock
                                  </label>
                                  <input
                                    id="qsub-stock"
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={quickSub.current_stock}
                                    onChange={(e) => setQuickSub({ ...quickSub, current_stock: e.target.value })}
                                    className="w-full p-1.5 border border-slate-200 rounded text-[11px]"
                                  />
                                </div>
                                <div>
                                  <label htmlFor="qsub-uom" className="block text-[11px] font-medium text-slate-700 mb-0.5">
                                    UOM
                                  </label>
                                  <input
                                    id="qsub-uom"
                                    type="text"
                                    value={quickSub.uom}
                                    onChange={(e) => setQuickSub({ ...quickSub, uom: e.target.value })}
                                    className="w-full p-1.5 border border-slate-200 rounded text-[11px]"
                                  />
                                </div>
                                <div>
                                  <label htmlFor="qsub-qty" className="block text-[11px] font-semibold text-indigo-800 mb-0.5">
                                    Qty / End Product <span className="text-rose-600">*</span>
                                  </label>
                                  <input
                                    id="qsub-qty"
                                    type="number"
                                    step="0.0001"
                                    min="0.0001"
                                    value={quickSub.quantity_required}
                                    onChange={(e) => setQuickSub({ ...quickSub, quantity_required: e.target.value })}
                                    className="w-full p-1.5 border border-indigo-300 bg-indigo-50/30 rounded text-[11px] font-mono text-center"
                                  />
                                </div>
                                <div>
                                  <label htmlFor="qsub-notes" className="block text-[11px] font-medium text-slate-700 mb-0.5">
                                    Role / Notes
                                  </label>
                                  <input
                                    id="qsub-notes"
                                    type="text"
                                    placeholder="Optional"
                                    value={quickSub.notes}
                                    onChange={(e) => setQuickSub({ ...quickSub, notes: e.target.value })}
                                    className="w-full p-1.5 border border-slate-200 rounded text-[11px]"
                                  />
                                </div>
                              </div>

                              <div className="flex items-center justify-end gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowQuickSubForm(false);
                                    setQuickSubError('');
                                  }}
                                  className="h-7 px-2.5 border border-slate-200 bg-white text-slate-600 rounded text-[11px] font-medium hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={creatingQuickSub}
                                  onClick={handleQuickCreateSubMaterial}
                                  className="h-7 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-[11px] font-semibold disabled:opacity-50"
                                >
                                  {creatingQuickSub ? 'Creating...' : 'Create in Inventory & Attach'}
                                </button>
                              </div>
                            </fieldset>
                          )}

                          {/* LIST OF ASSIGNED SUB-MATERIALS */}
                          {(formState.sub_assemblies || []).length === 0 ? (
                            <div className="text-[11px] text-slate-500 bg-white/90 border border-dashed border-indigo-200 rounded-md px-3 py-3 text-center">
                              No sub-materials attached yet. Click <strong>Select Existing</strong> to pick from Product Inventory, or{' '}
                              <strong>Create New Sub-Material</strong> if it isn&apos;t in inventory yet.
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {(formState.sub_assemblies || []).map((row, idx) => {
                                const pickedIds = new Set(
                                  (formState.sub_assemblies || [])
                                    .filter((_, i) => i !== idx)
                                    .map((r) => String(r.sub_product_id))
                                    .filter(Boolean)
                                );
                                const subCandidates = products
                                  .filter((cand) => Number(cand.id) !== Number(editingId) && cand.product_type === 'sub_assembly')
                                  .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
                                const otherCandidates = products
                                  .filter((cand) => Number(cand.id) !== Number(editingId) && cand.product_type !== 'sub_assembly')
                                  .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
                                const selectedProd = products.find((p) => String(p.id) === String(row.sub_product_id));
                                const lineCost = selectedProd
                                  ? Number(row.quantity_required || 0) * Number(selectedProd.unit_price || 0)
                                  : 0;

                                return (
                                  <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-white p-2 rounded-md border border-indigo-100">
                                    <div className="col-span-12 sm:col-span-5">
                                      <select
                                        aria-label={`Sub-material for row ${idx + 1}`}
                                        value={row.sub_product_id || ''}
                                        onChange={(e) => updateSubAssemblyRow(idx, { sub_product_id: e.target.value })}
                                        className="w-full p-1.5 border border-slate-200 rounded bg-white text-[11px]"
                                      >
                                        <option value="">-- Select Sub-Material from Inventory --</option>
                                        {subCandidates.length > 0 && (
                                          <optgroup label="Sub-Materials in Product Inventory">
                                            {subCandidates.map((cand) => (
                                              <option key={cand.id} value={cand.id} disabled={pickedIds.has(String(cand.id))}>
                                                {cand.sku} — {cand.name} (₹{Number(cand.unit_price || 0).toLocaleString()} · Stock: {Number(cand.current_stock || 0)})
                                              </option>
                                            ))}
                                          </optgroup>
                                        )}
                                        {otherCandidates.length > 0 && (
                                          <optgroup label="Other Products">
                                            {otherCandidates.map((cand) => (
                                              <option key={cand.id} value={cand.id} disabled={pickedIds.has(String(cand.id))}>
                                                {cand.sku} — {cand.name} (₹{Number(cand.unit_price || 0).toLocaleString()} · Stock: {Number(cand.current_stock || 0)})
                                              </option>
                                            ))}
                                          </optgroup>
                                        )}
                                      </select>
                                    </div>
                                    <div className="col-span-5 sm:col-span-2">
                                      <div className="flex items-center gap-1">
                                        <input
                                          type="number"
                                          step="0.0001"
                                          min="0.0001"
                                          aria-label={`Quantity required for sub-material row ${idx + 1}`}
                                          value={row.quantity_required ?? 1}
                                          onChange={(e) => updateSubAssemblyRow(idx, { quantity_required: e.target.value })}
                                          title="Quantity required per 1 End Product"
                                          className="w-full p-1.5 border border-slate-200 rounded text-[11px] text-center font-mono"
                                        />
                                        <span className="text-[10px] text-slate-400 shrink-0">{selectedProd?.uom || 'Units'}</span>
                                      </div>
                                    </div>
                                    <div className="col-span-5 sm:col-span-2">
                                      <input
                                        type="text"
                                        placeholder="Notes (opt.)"
                                        aria-label={`Notes for sub-material row ${idx + 1}`}
                                        value={row.notes || ''}
                                        onChange={(e) => updateSubAssemblyRow(idx, { notes: e.target.value })}
                                        className="w-full p-1.5 border border-slate-200 rounded text-[11px]"
                                      />
                                    </div>
                                    <div className="col-span-10 sm:col-span-2 text-right leading-tight">
                                      <span className="font-mono font-semibold text-[11px] text-slate-800 block">
                                        ₹{lineCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                      </span>
                                      {selectedProd && (
                                        <span
                                          className={`text-[9px] font-medium ${
                                            Number(selectedProd.current_stock || 0) >= Number(row.quantity_required || 0)
                                              ? 'text-emerald-700'
                                              : 'text-rose-600'
                                          }`}
                                        >
                                          Stock: {Number(selectedProd.current_stock || 0)}
                                        </span>
                                      )}
                                    </div>
                                    <div className="col-span-2 sm:col-span-1 text-right">
                                      <button
                                        type="button"
                                        onClick={() => removeSubAssemblyRow(idx)}
                                        className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50"
                                        title="Remove sub-material"
                                        aria-label={`Remove sub-material row ${idx + 1}`}
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Optional Legacy Raw Materials BOM (collapsed unless already populated) */}
                        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              aria-expanded={showRawBom}
                              aria-controls="optional-raw-materials-panel"
                              onClick={() => setShowRawBom((v) => !v)}
                              className="font-semibold text-slate-800 text-xs inline-flex items-center gap-1.5 hover:text-slate-950 text-left"
                            >
                              <Boxes className="h-3.5 w-3.5 text-slate-600" />
                              Additional Raw Materials / Consumables ({(formState.bom || []).length}) — Optional
                              <span className="text-[10px] font-normal text-slate-500">
                                ({showRawBom ? 'Hide' : 'Show'})
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={addBomRow}
                              className="h-6 px-2 bg-slate-800 hover:bg-slate-700 text-white rounded text-[10px] font-medium inline-flex items-center gap-1"
                            >
                              <Plus className="h-3 w-3" /> Add Raw Material
                            </button>
                          </div>

                          {showRawBom && (
                          <div id="optional-raw-materials-panel" className="mt-2.5 space-y-2">
                            {(formState.bom || []).length === 0 ? (
                              <p className="text-[11px] text-slate-500">No extra raw materials attached.</p>
                            ) : (
                              (formState.bom || []).map((row, idx) => {
                                const pickedIds = new Set(
                                  (formState.bom || [])
                                    .filter((_, i) => i !== idx)
                                    .map((r) => String(r.raw_material_id))
                                    .filter(Boolean)
                                );
                                const selectedRm = rawMaterials.find((rm) => String(rm.id) === String(row.raw_material_id));
                                const lineCost = selectedRm
                                  ? Number(row.quantity_required || 0) * Number(selectedRm.unit_cost || 0)
                                  : 0;

                                return (
                                  <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-white p-2 rounded-md border border-slate-200">
                                    <div className="col-span-12 sm:col-span-6">
                                      <select
                                        aria-label={`Raw material for row ${idx + 1}`}
                                        value={row.raw_material_id || ''}
                                        onChange={(e) => updateBomRow(idx, { raw_material_id: e.target.value })}
                                        className="w-full p-1.5 border border-slate-200 rounded bg-white text-[11px]"
                                      >
                                        <option value="">-- Select Raw Material --</option>
                                        {rawMaterials.map((rm) => (
                                          <option key={rm.id} value={rm.id} disabled={pickedIds.has(String(rm.id))}>
                                            {rm.sku} — {rm.name} (Stock: {Number(rm.current_stock || 0)} {rm.uom} · ₹{Number(rm.unit_cost || 0)})
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div className="col-span-6 sm:col-span-3">
                                      <div className="flex items-center gap-1">
                                        <input
                                          type="number"
                                          step="0.0001"
                                          min="0.0001"
                                          value={row.quantity_required ?? 1}
                                          onChange={(e) => updateBomRow(idx, { quantity_required: e.target.value })}
                                          className="w-full p-1.5 border border-slate-200 rounded text-[11px] text-center font-mono"
                                        />
                                        <span className="text-[10px] text-slate-500 shrink-0 w-11 truncate">
                                          {selectedRm?.uom || 'Units'}
                                        </span>
                                      </div>
                                    </div>
                                    <div className="col-span-4 sm:col-span-2 text-right font-mono text-[11px] text-slate-700">
                                      ₹{lineCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                    </div>
                                    <div className="col-span-2 sm:col-span-1 text-right">
                                      <button
                                        type="button"
                                        onClick={() => removeBomRow(idx)}
                                        className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-rose-50"
                                        title="Remove raw material"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                          )}
                        </div>

                        {/* Component Cost Summary */}
                        {((formState.sub_assemblies || []).length > 0 || (formState.bom || []).length > 0) && (() => {
                          const subCost = (formState.sub_assemblies || []).reduce((sum, r) => {
                            const p = products.find((cand) => String(cand.id) === String(r.sub_product_id));
                            return sum + Number(r.quantity_required || 0) * Number(p?.unit_price || 0);
                          }, 0);
                          const rmCost = (formState.bom || []).reduce((sum, r) => {
                            const rm = rawMaterials.find((cand) => String(cand.id) === String(r.raw_material_id));
                            return sum + Number(r.quantity_required || 0) * Number(rm?.unit_cost || 0);
                          }, 0);
                          const totalCompCost = subCost + rmCost;
                          return (
                            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-100/80 rounded-md border border-slate-200 text-[11px] text-slate-700">
                              <span>
                                Sub-Materials Cost / Unit:{' '}
                                <strong className="text-indigo-700">
                                  ₹{subCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                </strong>
                                {rmCost > 0 && (
                                  <>
                                    {' · '}Raw Materials:{' '}
                                    <strong className="text-slate-900">
                                      ₹{rmCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                    </strong>
                                  </>
                                )}
                              </span>
                              <div className="flex items-center gap-2">
                                <span>
                                  Total Material Cost:{' '}
                                  <strong className="text-slate-900">
                                    ₹{totalCompCost.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                  </strong>
                                </span>
                                {Number(formState.unit_price || 0) <= 0 && totalCompCost > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setFormState((prev) => ({ ...prev, unit_price: Number(totalCompCost.toFixed(2)) }))}
                                    className="px-2 py-0.5 rounded bg-white border border-slate-300 hover:bg-slate-50 text-[10px] font-semibold text-slate-800"
                                  >
                                    Use as Unit Price
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="rm-sku" className="block font-medium text-slate-700 mb-1">
                          SKU <span className="text-rose-600">*</span>
                        </label>
                        <input
                          id="rm-sku"
                          name="sku"
                          required
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          value={formState.sku || ''}
                          onChange={(e) => setFormState({ ...formState, sku: e.target.value })}
                          className="w-full p-2 border border-slate-200 rounded-md font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="rm-category" className="block font-medium text-slate-700 mb-1">
                          Category
                        </label>
                        <input
                          id="rm-category"
                          name="category"
                          value={formState.category || ''}
                          onChange={(e) => setFormState({ ...formState, category: e.target.value })}
                          className="w-full p-2 border border-slate-200 rounded-md"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="rm-name" className="block font-medium text-slate-700 mb-1">
                        Name <span className="text-rose-600">*</span>
                      </label>
                      <input
                        id="rm-name"
                        name="name"
                        required
                        value={formState.name || ''}
                        onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                        className="w-full p-2 border border-slate-200 rounded-md"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label htmlFor="rm-stock" className="block font-medium text-slate-700 mb-1">
                          Stock
                        </label>
                        <input
                          id="rm-stock"
                          name="current_stock"
                          type="number"
                          step="0.01"
                          value={formState.current_stock ?? 0}
                          onChange={(e) => setFormState({ ...formState, current_stock: e.target.value })}
                          className="w-full p-2 border border-slate-200 rounded-md"
                        />
                      </div>
                      <div>
                        <label htmlFor="rm-reorder" className="block font-medium text-slate-700 mb-1">
                          Reorder Lvl
                        </label>
                        <input
                          id="rm-reorder"
                          name="reorder_level"
                          type="number"
                          step="0.01"
                          value={formState.reorder_level ?? 10}
                          onChange={(e) => setFormState({ ...formState, reorder_level: e.target.value })}
                          className="w-full p-2 border border-slate-200 rounded-md"
                        />
                      </div>
                      <div>
                        <label htmlFor="rm-cost" className="block font-medium text-slate-700 mb-1">
                          Unit Cost (₹)
                        </label>
                        <input
                          id="rm-cost"
                          name="unit_cost"
                          type="number"
                          step="0.01"
                          value={formState.unit_cost ?? 0}
                          onChange={(e) => setFormState({ ...formState, unit_cost: e.target.value })}
                          className="w-full p-2 border border-slate-200 rounded-md"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="rm-uom" className="block font-medium text-slate-700 mb-1">
                          UOM
                        </label>
                        <input
                          id="rm-uom"
                          name="uom"
                          value={formState.uom || 'Units'}
                          onChange={(e) => setFormState({ ...formState, uom: e.target.value })}
                          className="w-full p-2 border border-slate-200 rounded-md"
                        />
                      </div>
                      <div>
                        <label htmlFor="rm-location" className="block font-medium text-slate-700 mb-1">
                          Location
                        </label>
                        <input
                          id="rm-location"
                          name="location"
                          value={formState.location || 'Main Store'}
                          onChange={(e) => setFormState({ ...formState, location: e.target.value })}
                          className="w-full p-2 border border-slate-200 rounded-md"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="flex justify-end gap-2 px-4 py-3 border-t border-slate-100 bg-slate-50/50 shrink-0">
                <button
                  type="button"
                  onClick={closeModal}
                  className="h-8 px-3 border border-slate-200 bg-white text-slate-600 rounded-md font-medium hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-8 px-4 bg-slate-900 text-white rounded-md font-medium hover:bg-slate-800 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingId ? 'Save Changes' : isProducts ? (isEditingSubMaterial ? 'Save Sub-Material' : 'Save End Product') : 'Save Raw Material'}
                </button>
              </div>
            </form>
          </div>
        )}
      </dialog>
    </div>
  );
}
