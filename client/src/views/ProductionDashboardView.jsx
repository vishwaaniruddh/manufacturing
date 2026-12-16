// client/src/views/ProductionDashboardView.jsx
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { api } from '../services/api';
import EChartWrapper from '../components/dashboard/EChartWrapper';
import { computePresetDates, formatReadableDate, formatInrFull } from '../utils/dateRange';
import { exportToCsv } from '../utils/exportCsv';
import { canAccessTab } from '../utils/rbac';
import Pagination, { usePagination } from '../components/Pagination';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Boxes,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Hammer,
  Layers,
  PackageCheck,
  RefreshCw,
  Search,
  ShieldCheck,
  Truck
} from 'lucide-react';

const DATE_PRESETS = [
  { id: 'all', label: 'All Time' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: 'month', label: 'This Month' },
  { id: 'quarter', label: 'Quarter' }
];

const LEVEL_LABELS = {
  1: 'L1 Sizing',
  2: 'L2 Machining',
  3: 'L3 Sub-Assy',
  4: 'L4 Final Assy',
  5: 'L5 Load & Pack'
};

const STATE_META = {
  completed: { label: 'Done / Completed', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  partial: { label: 'Partial Completion', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  in_progress: { label: 'In Floor WIP', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  pending: { label: 'Pending Start', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  cancelled: { label: 'Cancelled', badge: 'bg-slate-100 text-slate-600 border-slate-200' }
};

function KpiCard({ icon: Icon, label, value, subtext, accent = 'slate', badge = null, onClick = null }) {
  const accentMap = {
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    sky: 'bg-sky-50 text-sky-700 border-sky-200',
    amber: 'bg-amber-50 text-amber-700 border-amber-200',
    rose: 'bg-rose-50 text-rose-700 border-rose-200',
    indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-200'
  };

  return (
    <div
      onClick={onClick || undefined}
      className={`bg-white p-3.5 rounded-xl border border-slate-200/90 shadow-xs flex flex-col justify-between gap-2 ${
        onClick ? 'cursor-pointer hover:border-slate-300 transition-colors' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider leading-tight">
          {label}
        </span>
        <span className={`h-7 w-7 rounded-lg border flex items-center justify-center shrink-0 ${accentMap[accent] || accentMap.slate}`}>
          <Icon className="h-3.5 w-3.5" />
        </span>
      </div>
      <div>
        <div className="flex items-baseline gap-2 flex-wrap">
          <span className="text-xl font-bold text-slate-900 tracking-tight">{value}</span>
          {badge && (
            <span className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${badge.cls}`}>
              {badge.text}
            </span>
          )}
        </div>
        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{subtext}</p>
      </div>
    </div>
  );
}

export default function ProductionDashboardView({
  currentUser,
  onNavigate,
  onViewWorkOrder,
  onCheckMaterialsForPO
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activePreset, setActivePreset] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Explorer state
  const [explorerTab, setExplorerTab] = useState('orders'); // 'orders' | 'work_orders'
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedOrderIds, setExpandedOrderIds] = useState({});

  const fetchDashboard = useCallback(async (nextFrom = fromDate, nextTo = toDate) => {
    setLoading(true);
    try {
      const res = await api.getProductionDashboard({
        from_date: nextFrom,
        to_date: nextTo
      });
      setData(res.data || null);
    } catch (err) {
      alert('Failed to load production dashboard: ' + err.message);
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    fetchDashboard('', '');
  }, []);

  const applyPreset = (presetId) => {
    const { from, to } = computePresetDates(presetId);
    setActivePreset(presetId);
    setFromDate(from);
    setToDate(to);
    fetchDashboard(from, to);
  };

  const applyCustomDates = (nextFrom, nextTo) => {
    setActivePreset('custom');
    setFromDate(nextFrom);
    setToDate(nextTo);
    fetchDashboard(nextFrom, nextTo);
  };

  const summary = data?.summary || {};
  const levelWip = data?.level_wip || [];
  const dailyThroughput = data?.daily_throughput || [];
  const productBreakdown = data?.product_breakdown || [];
  const orders = data?.orders || [];
  const workOrders = data?.work_orders || [];

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter === 'overdue' && !o.is_overdue) return false;
      if (statusFilter !== 'all' && statusFilter !== 'overdue' && o.completion_state !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const matchHeader =
        o.po_number?.toLowerCase().includes(q) ||
        o.customer_po_reference?.toLowerCase().includes(q) ||
        o.customer_name?.toLowerCase().includes(q);
      if (matchHeader) return true;
      return (o.items || []).some(
        (it) => it.product_name?.toLowerCase().includes(q) || it.product_sku?.toLowerCase().includes(q)
      );
    });
  }, [orders, statusFilter, searchQuery]);

  const filteredWorkOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workOrders.filter((w) => {
      if (statusFilter === 'partial' && !w.is_partial_split) return false;
      if (statusFilter === 'completed' && w.status !== 'completed') return false;
      if (statusFilter === 'in_progress' && w.status !== 'in_progress') return false;
      if (statusFilter === 'pending' && !['pending_materials', 'ready_to_start'].includes(w.status)) return false;
      if (!q) return true;
      return (
        w.work_order_number?.toLowerCase().includes(q) ||
        w.po_number?.toLowerCase().includes(q) ||
        w.customer_name?.toLowerCase().includes(q) ||
        w.product_name?.toLowerCase().includes(q) ||
        w.product_sku?.toLowerCase().includes(q)
      );
    });
  }, [workOrders, statusFilter, searchQuery]);

  const ordersPagination = usePagination(filteredOrders, 10);
  const wosPagination = usePagination(filteredWorkOrders, 10);

  const toggleExpandOrder = (poId) => {
    setExpandedOrderIds((prev) => ({ ...prev, [poId]: !prev[poId] }));
  };

  // 1. Order Completion Status Donut Option
  const orderStatusOption = useMemo(() => {
    const entries = [
      { key: 'completed', name: 'Done / Completed', value: summary.completed_orders || 0, color: '#10b981' },
      { key: 'partial', name: 'Partial Completion', value: summary.partial_orders || 0, color: '#0284c7' },
      { key: 'in_progress', name: 'In Floor WIP', value: summary.in_progress_orders || 0, color: '#6366f1' },
      { key: 'pending', name: 'Pending Start', value: summary.pending_orders || 0, color: '#f59e0b' },
      { key: 'cancelled', name: 'Cancelled', value: summary.cancelled_orders || 0, color: '#94a3b8' }
    ].filter((e) => e.value > 0);

    return {
      tooltip: {
        trigger: 'item',
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderColor: '#334155',
        textStyle: { color: '#f8fafc', fontSize: 11 },
        formatter: '{b}: <strong>{c}</strong> orders ({d}%)'
      },
      legend: {
        bottom: 0,
        textStyle: { fontSize: 11, color: '#475569' }
      },
      series: [
        {
          name: 'Order Completion',
          type: 'pie',
          radius: ['48%', '74%'],
          center: ['50%', '44%'],
          itemStyle: { borderRadius: 6, borderColor: '#fff', borderWidth: 2 },
          label: { show: true, formatter: '{c}', fontSize: 11, fontWeight: 'bold' },
          data: entries.length > 0
            ? entries.map((e) => ({
                name: e.name,
                value: e.value,
                stateKey: e.key,
                itemStyle: { color: e.color }
              }))
            : [{ name: 'No Orders', value: 1, itemStyle: { color: '#e2e8f0' }, label: { show: false } }]
        }
      ]
    };
  }, [summary]);

  // 2. Unit Fulfillment Pipeline Bar Option
  const unitPipelineOption = useMemo(() => {
    const cats = ['Ordered', 'Launched', 'In WIP', 'Rework Held', 'Done (L5)', 'Dispatched', 'Pending Launch'];
    const vals = [
      { value: summary.total_ordered_units || 0, itemStyle: { color: '#0f172a' } },
      { value: summary.total_launched_units || 0, itemStyle: { color: '#4f46e5' } },
      { value: summary.total_wip_units || 0, itemStyle: { color: '#0284c7' } },
      { value: summary.total_rework_units || 0, itemStyle: { color: '#f59e0b' } },
      { value: summary.total_completed_units || 0, itemStyle: { color: '#10b981' } },
      { value: summary.total_dispatched_units || 0, itemStyle: { color: '#059669' } },
      { value: summary.total_unlaunched_units || 0, itemStyle: { color: '#94a3b8' } }
    ];

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderColor: '#334155',
        textStyle: { color: '#f8fafc', fontSize: 11 }
      },
      grid: { top: 18, right: 16, bottom: 28, left: 10, containLabel: true },
      xAxis: {
        type: 'category',
        data: cats,
        axisLabel: { fontSize: 10, color: '#475569', interval: 0, rotate: 15 },
        axisLine: { lineStyle: { color: '#e2e8f0' } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { fontSize: 10, color: '#64748b' },
        splitLine: { lineStyle: { color: '#f1f5f9' } }
      },
      series: [
        {
          name: 'Units',
          type: 'bar',
          barMaxWidth: 34,
          itemStyle: { borderRadius: [4, 4, 0, 0] },
          label: { show: true, position: 'top', fontSize: 10, color: '#334155', fontWeight: 'bold' },
          data: vals
        }
      ]
    };
  }, [summary]);

  // 3. 5-Level Shop-Floor WIP & Bottleneck Stacked Bar Option
  const levelWipOption = useMemo(() => {
    const labels = levelWip.map((l) => LEVEL_LABELS[l.level] || `Level ${l.level}`);
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderColor: '#334155',
        textStyle: { color: '#f8fafc', fontSize: 11 }
      },
      legend: {
        bottom: 0,
        textStyle: { fontSize: 11, color: '#475569' }
      },
      grid: { top: 16, right: 16, bottom: 34, left: 10, containLabel: true },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { fontSize: 10, color: '#475569' },
        axisLine: { lineStyle: { color: '#e2e8f0' } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { fontSize: 10, color: '#64748b' },
        splitLine: { lineStyle: { color: '#f1f5f9' } }
      },
      series: [
        {
          name: 'Pending QC',
          type: 'bar',
          stack: 'units',
          barMaxWidth: 34,
          itemStyle: { color: '#0284c7' },
          data: levelWip.map((l) => l.pending_qty || 0)
        },
        {
          name: 'Rework Held',
          type: 'bar',
          stack: 'units',
          barMaxWidth: 34,
          itemStyle: { color: '#f59e0b' },
          data: levelWip.map((l) => l.rework_qty || 0)
        },
        {
          name: 'Passed Gate',
          type: 'bar',
          stack: 'units',
          barMaxWidth: 34,
          itemStyle: { color: '#10b981', borderRadius: [4, 4, 0, 0] },
          data: levelWip.map((l) => l.passed_qty || 0)
        }
      ]
    };
  }, [levelWip]);

  // 4. Per-Order Partial Completion Stacked Horizontal Bar (Top 10 Orders)
  const orderProgressOption = useMemo(() => {
    const topOrders = orders.slice(0, 10).reverse();
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderColor: '#334155',
        textStyle: { color: '#f8fafc', fontSize: 11 },
        valueFormatter: (v) => `${v}%`
      },
      legend: {
        bottom: 0,
        textStyle: { fontSize: 11, color: '#475569' }
      },
      grid: { top: 12, right: 18, bottom: 34, left: 10, containLabel: true },
      xAxis: {
        type: 'value',
        max: 100,
        axisLabel: { fontSize: 10, color: '#64748b', formatter: '{value}%' },
        splitLine: { lineStyle: { color: '#f1f5f9' } }
      },
      yAxis: {
        type: 'category',
        data: topOrders.map((o) => `${o.po_number}`),
        axisLabel: { fontSize: 10, color: '#334155', fontWeight: 'bold' },
        axisLine: { lineStyle: { color: '#e2e8f0' } }
      },
      series: [
        {
          name: 'Finished (L5 Done)',
          type: 'bar',
          stack: 'pct',
          barMaxWidth: 20,
          itemStyle: { color: '#10b981' },
          data: topOrders.map((o) => o.completion_pct)
        },
        {
          name: 'Partial Floor WIP (L1–L4)',
          type: 'bar',
          stack: 'pct',
          barMaxWidth: 20,
          itemStyle: { color: '#38bdf8' },
          data: topOrders.map((o) => Math.max(0, Number((o.floor_progress_pct - o.completion_pct).toFixed(1))))
        },
        {
          name: 'Pending / Remaining',
          type: 'bar',
          stack: 'pct',
          barMaxWidth: 20,
          itemStyle: { color: '#e2e8f0', borderRadius: [0, 4, 4, 0] },
          data: topOrders.map((o) => Math.max(0, Number((100 - Math.max(o.completion_pct, o.floor_progress_pct)).toFixed(1))))
        }
      ]
    };
  }, [orders]);

  // 5. Daily QC & Production Throughput Trend
  const throughputOption = useMemo(() => {
    const dates = dailyThroughput.map((d) => d.dt);
    return {
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderColor: '#334155',
        textStyle: { color: '#f8fafc', fontSize: 11 }
      },
      legend: {
        bottom: 0,
        textStyle: { fontSize: 11, color: '#475569' }
      },
      grid: { top: 18, right: 16, bottom: 34, left: 10, containLabel: true },
      xAxis: {
        type: 'category',
        data: dates,
        axisLabel: { fontSize: 10, color: '#64748b' },
        axisLine: { lineStyle: { color: '#e2e8f0' } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { fontSize: 10, color: '#64748b' },
        splitLine: { lineStyle: { color: '#f1f5f9' } }
      },
      series: [
        {
          name: 'Units Passed QC',
          type: 'bar',
          barMaxWidth: 26,
          itemStyle: { color: '#10b981', borderRadius: [4, 4, 0, 0] },
          data: dailyThroughput.map((d) => Number(d.passed_units || 0))
        },
        {
          name: 'Rework / Rejected',
          type: 'bar',
          barMaxWidth: 26,
          itemStyle: { color: '#f43f5e', borderRadius: [4, 4, 0, 0] },
          data: dailyThroughput.map((d) => Number(d.rejected_units || 0))
        },
        {
          name: 'Inspections',
          type: 'line',
          smooth: true,
          itemStyle: { color: '#0284c7' },
          data: dailyThroughput.map((d) => Number(d.inspection_count || 0))
        }
      ]
    };
  }, [dailyThroughput]);

  // 6. Product-Wise Completion Breakdown Option
  const productOutputOption = useMemo(() => {
    const list = productBreakdown.slice(0, 8);
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(15, 23, 42, 0.94)',
        borderColor: '#334155',
        textStyle: { color: '#f8fafc', fontSize: 11 }
      },
      legend: {
        bottom: 0,
        textStyle: { fontSize: 11, color: '#475569' }
      },
      grid: { top: 18, right: 16, bottom: 36, left: 10, containLabel: true },
      xAxis: {
        type: 'category',
        data: list.map((p) => p.sku),
        axisLabel: { fontSize: 10, color: '#475569' },
        axisLine: { lineStyle: { color: '#e2e8f0' } }
      },
      yAxis: {
        type: 'value',
        axisLabel: { fontSize: 10, color: '#64748b' },
        splitLine: { lineStyle: { color: '#f1f5f9' } }
      },
      series: [
        {
          name: 'Done (L5)',
          type: 'bar',
          stack: 'u',
          barMaxWidth: 32,
          itemStyle: { color: '#10b981' },
          data: list.map((p) => p.completed_units)
        },
        {
          name: 'In WIP',
          type: 'bar',
          stack: 'u',
          barMaxWidth: 32,
          itemStyle: { color: '#0284c7' },
          data: list.map((p) => p.wip_units)
        },
        {
          name: 'Pending Launch',
          type: 'bar',
          stack: 'u',
          barMaxWidth: 32,
          itemStyle: { color: '#cbd5e1', borderRadius: [4, 4, 0, 0] },
          data: list.map((p) => p.pending_launch_units)
        }
      ]
    };
  }, [productBreakdown]);

  const handleExportOrdersCsv = () => {
    exportToCsv(
      'production_orders_status',
      [
        { header: 'PO Number', accessor: 'po_number' },
        { header: 'Client Ref', accessor: 'customer_po_reference' },
        { header: 'Customer', accessor: 'customer_name' },
        { header: 'PO Date', accessor: 'po_date' },
        { header: 'Deadline', accessor: 'delivery_deadline' },
        { header: 'Status', accessor: (o) => STATE_META[o.completion_state]?.label || o.completion_state },
        { header: 'Ordered Units', accessor: 'ordered_units' },
        { header: 'Launched Units', accessor: 'launched_units' },
        { header: 'Done Units', accessor: 'completed_units' },
        { header: 'WIP Units', accessor: 'wip_units' },
        { header: 'Rework Units', accessor: 'rework_units' },
        { header: 'Pending Launch', accessor: 'unlaunched_units' },
        { header: 'Completion %', accessor: (o) => `${o.completion_pct}%` },
        { header: 'Floor Progress %', accessor: (o) => `${o.floor_progress_pct}%` }
      ],
      filteredOrders
    );
  };

  if (loading && !data) {
    return (
      <div className="bg-white rounded-xl border border-slate-200/90 p-12 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
        <Clock className="h-4 w-4 animate-spin" /> Loading Production Command Dashboard...
      </div>
    );
  }

  const activeRangeText =
    fromDate || toDate
      ? `${fromDate ? formatReadableDate(fromDate) : 'Start'} → ${toDate ? formatReadableDate(toDate) : 'Today'}`
      : 'All Time';

  return (
    <div className="space-y-4">
      {/* Header & Date Filters */}
      <header className="bg-white p-4 rounded-xl border border-slate-200/90 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center justify-center h-7 w-7 rounded-lg bg-slate-900 text-white">
                <Activity className="h-4 w-4" />
              </span>
              <h1 className="text-base font-bold text-slate-900 tracking-tight">
                Production Command &amp; Order Completion Dashboard
              </h1>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200">
                Live Shop Floor
              </span>
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                {activeRangeText}
              </span>
              {loading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-sky-600 font-medium">
                  <RefreshCw className="h-3 w-3 animate-spin" /> Refreshing...
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Track every customer order from launch through 5-level production — done, partial completion, stage WIP, rework, and pending units.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canAccessTab(currentUser, 'mrp') && (
              <button
                type="button"
                onClick={() => onNavigate('mrp')}
                className="h-8 px-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md text-xs font-medium inline-flex items-center gap-1.5 shadow-xs"
              >
                <Boxes className="h-3.5 w-3.5 text-amber-600" /> BOM &amp; Requisitions
              </button>
            )}
            {canAccessTab(currentUser, 'manufacturing') && (
              <button
                type="button"
                onClick={() => onNavigate('manufacturing')}
                className="h-8 px-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md text-xs font-medium inline-flex items-center gap-1.5 shadow-xs"
              >
                <Hammer className="h-3.5 w-3.5 text-sky-600" /> 5-Level Floor
              </button>
            )}
            <button
              type="button"
              onClick={handleExportOrdersCsv}
              className="h-8 px-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md text-xs font-medium inline-flex items-center gap-1 shadow-xs"
            >
              <Download className="h-3.5 w-3.5" /> Export
            </button>
            <button
              type="button"
              onClick={() => fetchDashboard(fromDate, toDate)}
              className="h-8 px-3 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-medium inline-flex items-center gap-1.5 shadow-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Sync
            </button>
          </div>
        </div>

        {/* Date Presets */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-0.5 rounded-md border border-slate-200 text-xs">
            {DATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  activePreset === p.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Calendar className="h-3.5 w-3.5 text-slate-400" />
            <input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => applyCustomDates(e.target.value, toDate)}
              className="h-7 px-2 border border-slate-200 rounded bg-white text-xs text-slate-700"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              aria-label="To date"
              value={toDate}
              onChange={(e) => applyCustomDates(fromDate, e.target.value)}
              className="h-7 px-2 border border-slate-200 rounded bg-white text-xs text-slate-700"
            />
          </div>
        </div>
      </header>

      {/* 6 Hero KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard
          icon={PackageCheck}
          label="Orders Status"
          value={summary.total_orders || 0}
          accent="slate"
          badge={
            summary.partial_orders > 0
              ? { text: `${summary.partial_orders} Partial`, cls: 'bg-sky-50 text-sky-700 border-sky-200' }
              : null
          }
          subtext={`${summary.completed_orders || 0} Done • ${summary.in_progress_orders || 0} WIP • ${summary.pending_orders || 0} Pending`}
          onClick={() => setStatusFilter('all')}
        />
        <KpiCard
          icon={CheckCircle2}
          label="Units Done (L5)"
          value={`${summary.total_completed_units || 0} / ${summary.total_ordered_units || 0}`}
          accent="emerald"
          badge={{ text: `${summary.overall_completion_pct || 0}%`, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }}
          subtext="Finished units cleared Level 5 QC"
          onClick={() => setStatusFilter('completed')}
        />
        <KpiCard
          icon={Layers}
          label="Floor Progress"
          value={`${summary.overall_floor_progress_pct || 0}%`}
          accent="sky"
          badge={{ text: `${summary.total_wip_units || 0} WIP`, cls: 'bg-sky-50 text-sky-700 border-sky-200' }}
          subtext={`Weighted L1–L5 progress across ${summary.total_work_orders || 0} WOs`}
          onClick={() => setStatusFilter('partial')}
        />
        <KpiCard
          icon={Clock}
          label="Pending Launch"
          value={summary.total_unlaunched_units || 0}
          accent="amber"
          badge={
            summary.pending_requisitions > 0
              ? { text: `${summary.pending_requisitions} Req`, cls: 'bg-amber-50 text-amber-800 border-amber-200' }
              : null
          }
          subtext={`Ordered units not yet sent to floor (${summary.pending_orders || 0} orders)`}
          onClick={() => setStatusFilter('pending')}
        />
        <KpiCard
          icon={ShieldCheck}
          label="Rework & QC Yield"
          value={`${summary.qc_unit_yield_pct ?? 100}%`}
          accent={summary.total_rework_units > 0 ? 'rose' : 'emerald'}
          badge={
            summary.total_rework_units > 0
              ? { text: `${summary.total_rework_units} Rework`, cls: 'bg-rose-50 text-rose-700 border-rose-200' }
              : { text: '0 Rework', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
          }
          subtext={`${summary.qc_passed_units || 0} passed / ${summary.qc_rejected_units || 0} rejected`}
        />
        <KpiCard
          icon={Truck}
          label="Schedule & Dispatch"
          value={summary.total_dispatched_units || 0}
          accent={summary.overdue_orders > 0 ? 'rose' : 'indigo'}
          badge={
            summary.overdue_orders > 0
              ? { text: `${summary.overdue_orders} Overdue`, cls: 'bg-rose-50 text-rose-700 border-rose-200' }
              : { text: `${summary.due_7d_orders || 0} Due 7d`, cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' }
          }
          subtext="Dispatched units • click to filter overdue"
          onClick={() => setStatusFilter('overdue')}
        />
      </section>

      {/* Advanced Charts Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* 1. Order Completion Status Donut */}
        <div className="lg:col-span-4 bg-white p-4 rounded-xl border border-slate-200/90 shadow-xs">
          <div className="mb-2">
            <h2 className="text-xs font-bold text-slate-900">Order Completion Breakdown</h2>
            <p className="text-[11px] text-slate-500">Click any slice to filter the order tracker below</p>
          </div>
          <EChartWrapper
            option={orderStatusOption}
            height={250}
            onChartClick={(params) => {
              const key = params?.data?.stateKey;
              if (key) setStatusFilter(key);
            }}
          />
        </div>

        {/* 2. Unit Production & Completion Pipeline */}
        <div className="lg:col-span-8 bg-white p-4 rounded-xl border border-slate-200/90 shadow-xs">
          <div className="mb-2">
            <h2 className="text-xs font-bold text-slate-900">Unit Production &amp; Fulfillment Pipeline</h2>
            <p className="text-[11px] text-slate-500">
              End-to-end unit flow: Ordered &rarr; Launched &rarr; Shop-Floor WIP &rarr; Done (L5) &rarr; Dispatched vs Pending
            </p>
          </div>
          <EChartWrapper option={unitPipelineOption} height={250} />
        </div>

        {/* 3. 5-Level Shop-Floor WIP & Bottleneck Stacked Bar */}
        <div className="lg:col-span-6 bg-white p-4 rounded-xl border border-slate-200/90 shadow-xs">
          <div className="mb-2">
            <h2 className="text-xs font-bold text-slate-900">5-Level Shop-Floor WIP &amp; Partial Bottlenecks</h2>
            <p className="text-[11px] text-slate-500">
              Live unit split across Levels 1–5 (Pending QC, Rework Held, Passed Gate)
            </p>
          </div>
          <EChartWrapper option={levelWipOption} height={260} />
        </div>

        {/* 4. Per-Order Partial Completion Stacked Bars */}
        <div className="lg:col-span-6 bg-white p-4 rounded-xl border border-slate-200/90 shadow-xs">
          <div className="mb-2">
            <h2 className="text-xs font-bold text-slate-900">Per-Order Completion &amp; Partial Progress (%)</h2>
            <p className="text-[11px] text-slate-500">
              Finished L5 % + Partial Floor WIP (L1–L4) % vs Remaining % for latest orders
            </p>
          </div>
          {orders.length === 0 ? (
            <div className="h-[260px] flex items-center justify-center text-xs text-slate-400">
              No purchase orders in selected range yet.
            </div>
          ) : (
            <EChartWrapper option={orderProgressOption} height={260} />
          )}
        </div>

        {/* 5. Daily QC & Production Throughput Trend */}
        <div className="lg:col-span-6 bg-white p-4 rounded-xl border border-slate-200/90 shadow-xs">
          <div className="mb-2">
            <h2 className="text-xs font-bold text-slate-900">Daily QC &amp; Production Throughput</h2>
            <p className="text-[11px] text-slate-500">Passed units vs rework/rejected units by inspection date</p>
          </div>
          {dailyThroughput.length === 0 ? (
            <div className="h-[240px] flex items-center justify-center text-xs text-slate-400">
              No QC stage inspections recorded in this period yet.
            </div>
          ) : (
            <EChartWrapper option={throughputOption} height={240} />
          )}
        </div>

        {/* 6. Product-Wise Completion Breakdown */}
        <div className="lg:col-span-6 bg-white p-4 rounded-xl border border-slate-200/90 shadow-xs">
          <div className="mb-2">
            <h2 className="text-xs font-bold text-slate-900">Product-Wise Production Output</h2>
            <p className="text-[11px] text-slate-500">Done (L5), Active WIP, and Pending Launch units by product SKU</p>
          </div>
          {productBreakdown.length === 0 ? (
            <div className="h-[240px] flex items-center justify-center text-xs text-slate-400">
              No product orders found in selected range.
            </div>
          ) : (
            <EChartWrapper option={productOutputOption} height={240} />
          )}
        </div>
      </section>

      {/* Interactive Order & Work Order Tracker */}
      <section className="bg-white rounded-xl border border-slate-200/90 shadow-xs overflow-hidden">
        <div className="p-3.5 bg-slate-50/70 border-b border-slate-200/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-slate-200/70 p-0.5 rounded-md border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => setExplorerTab('orders')}
                className={`px-3 py-1 rounded font-semibold transition-colors ${
                  explorerTab === 'orders' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Orders Status ({orders.length})
              </button>
              <button
                type="button"
                onClick={() => setExplorerTab('work_orders')}
                className={`px-3 py-1 rounded font-semibold transition-colors ${
                  explorerTab === 'work_orders' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Work Orders &amp; L1–L5 Splits ({workOrders.length})
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              {[
                { id: 'all', label: `All (${orders.length})` },
                { id: 'partial', label: `Partial (${summary.partial_orders || 0})` },
                { id: 'in_progress', label: `In WIP (${summary.in_progress_orders || 0})` },
                { id: 'pending', label: `Pending (${summary.pending_orders || 0})` },
                { id: 'completed', label: `Done (${summary.completed_orders || 0})` },
                { id: 'overdue', label: `Overdue (${summary.overdue_orders || 0})` }
              ].map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`px-2 py-1 rounded-md font-medium border transition-colors ${
                    statusFilter === pill.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[210px]">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                placeholder="Search PO, customer, SKU..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-2.5 py-1 text-xs border border-slate-200 rounded-md bg-white focus:ring-1 focus:ring-slate-900"
              />
            </div>
          </div>
        </div>

        {/* TAB 1: ALL ORDERS STATUS & PARTIAL COMPLETION TRACKER */}
        {explorerTab === 'orders' ? (
          ordersPagination.totalItems === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400">
              No orders match your current filter.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/90 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2.5 w-8"></th>
                      <th className="px-3 py-2.5">Order &amp; Customer</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5 min-w-[200px]">Completion &amp; Partial Progress</th>
                      <th className="px-3 py-2.5 text-center">Ordered</th>
                      <th className="px-3 py-2.5 text-center">Done (L5)</th>
                      <th className="px-3 py-2.5 text-center">WIP</th>
                      <th className="px-3 py-2.5 text-center">Pending</th>
                      <th className="px-3 py-2.5">5-Level Split (L1–L5)</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ordersPagination.paginatedItems.map((ord) => {
                      const isExpanded = Boolean(expandedOrderIds[ord.po_id]);
                      const meta = STATE_META[ord.completion_state] || STATE_META.pending;
                      const doneW = ord.completion_pct;
                      const wipExtraW = Math.max(0, ord.floor_progress_pct - ord.completion_pct);

                      return (
                        <React.Fragment key={ord.po_id}>
                          <tr className="hover:bg-slate-50/70 align-top">
                            <td className="px-3 py-3 text-center">
                              <button
                                type="button"
                                onClick={() => toggleExpandOrder(ord.po_id)}
                                aria-expanded={isExpanded}
                                title="Expand line items & work orders"
                                className="p-1 rounded hover:bg-slate-200/70 text-slate-500"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onNavigate('purchase_order_detail', { poId: ord.po_id, poMode: 'view' })}
                                  className="font-mono font-bold text-slate-900 hover:text-sky-700 hover:underline"
                                >
                                  {ord.po_number}
                                </button>
                                {ord.is_overdue && (
                                  <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-rose-50 text-rose-700 border border-rose-200">
                                    Overdue ({Math.abs(ord.days_left)}d)
                                  </span>
                                )}
                                {!ord.is_overdue && ord.is_due_7d && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                    Due in {ord.days_left}d
                                  </span>
                                )}
                              </div>
                              <p className="font-medium text-slate-800 mt-0.5">{ord.customer_name}</p>
                              <p className="text-[10px] text-slate-400 font-mono">
                                {ord.customer_po_reference} &bull; Due {ord.delivery_deadline}
                              </p>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold ${meta.badge}`}>
                                {meta.label}
                              </span>
                              {ord.pending_requisitions > 0 && (
                                <span className="block mt-1 text-[10px] font-medium text-amber-700">
                                  {ord.pending_requisitions} Material Req. Pending
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex items-center justify-between text-[10px] mb-1">
                                <span className="font-semibold text-emerald-700">Done: {ord.completion_pct}%</span>
                                <span className="font-medium text-sky-700">Floor: {ord.floor_progress_pct}%</span>
                              </div>
                              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden flex border border-slate-200/60">
                                <div
                                  style={{ width: `${doneW}%` }}
                                  className="bg-emerald-500 h-full"
                                  title={`Finished (L5): ${doneW}%`}
                                />
                                <div
                                  style={{ width: `${wipExtraW}%` }}
                                  className="bg-sky-400 h-full"
                                  title={`In-floor progress (L1–L4): ${wipExtraW.toFixed(1)}%`}
                                />
                              </div>
                              <p className="text-[10px] text-slate-500 mt-1">
                                {ord.work_orders.length} WO(s) &bull; {ord.dispatched_units} dispatched
                                {ord.rework_units > 0 && (
                                  <span className="text-rose-600 font-semibold"> &bull; {ord.rework_units} rework</span>
                                )}
                              </p>
                            </td>
                            <td className="px-3 py-3 text-center font-bold text-slate-900">{ord.ordered_units}</td>
                            <td className="px-3 py-3 text-center font-bold text-emerald-700">{ord.completed_units}</td>
                            <td className="px-3 py-3 text-center font-semibold text-sky-700">{ord.wip_units}</td>
                            <td className="px-3 py-3 text-center font-semibold text-amber-700">{ord.unlaunched_units}</td>
                            <td className="px-3 py-3">
                              <div className="flex items-center gap-1">
                                {[1, 2, 3, 4, 5].map((lvl) => {
                                  const st = ord.level_breakdown?.[lvl] || { pending_qty: 0, rework_qty: 0, passed_qty: 0 };
                                  const active = st.pending_qty + st.rework_qty;
                                  return (
                                    <div
                                      key={lvl}
                                      title={`Level ${lvl}: ${st.pending_qty} pending, ${st.rework_qty} rework, ${st.passed_qty} passed`}
                                      className={`px-1.5 py-0.5 rounded border text-[10px] font-mono text-center min-w-[34px] ${
                                        st.rework_qty > 0
                                          ? 'bg-rose-50 border-rose-200 text-rose-700 font-bold'
                                          : active > 0
                                          ? 'bg-sky-50 border-sky-200 text-sky-800 font-semibold'
                                          : st.passed_qty > 0
                                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                          : 'bg-slate-50 border-slate-200 text-slate-400'
                                      }`}
                                    >
                                      L{lvl}:{active > 0 ? active : st.passed_qty > 0 ? '✓' : '0'}
                                    </div>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right whitespace-nowrap space-x-1">
                              {onCheckMaterialsForPO && canAccessTab(currentUser, 'mrp') && (
                                <button
                                  type="button"
                                  onClick={() => onCheckMaterialsForPO({ id: ord.po_id, po_number: ord.po_number })}
                                  className="h-7 px-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded text-[11px] font-medium"
                                >
                                  BOM / Launch
                                </button>
                              )}
                            </td>
                          </tr>

                          {/* Expanded PO Line Items & Work Orders */}
                          {isExpanded && (
                            <tr className="bg-slate-50/80">
                              <td colSpan={10} className="px-6 py-3 space-y-3 border-t border-slate-200/80">
                                {/* Line Items Breakdown */}
                                <div>
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                    Ordered Products &amp; Line Item Completion ({ord.items.length})
                                  </p>
                                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {ord.items.map((it) => (
                                      <div key={it.id} className="bg-white p-2.5 rounded-md border border-slate-200 text-xs space-y-1">
                                        <div className="flex items-start justify-between gap-2">
                                          <div className="min-w-0">
                                            <p className="font-semibold text-slate-900 truncate">{it.product_name}</p>
                                            <span className="font-mono text-[10px] text-slate-500">{it.product_sku}</span>
                                          </div>
                                          <span className="font-bold text-emerald-700 text-[11px] shrink-0">
                                            {it.completion_pct}% Done
                                          </span>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-600 pt-1 border-t border-slate-100">
                                          <span>Ordered: <strong>{it.ordered_qty}</strong></span>
                                          <span>Launched: <strong>{it.launched_qty}</strong></span>
                                          <span>Done: <strong className="text-emerald-700">{it.completed_qty}</strong></span>
                                          <span>Pending: <strong className="text-amber-700">{it.remaining_to_launch}</strong></span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>

                                {/* Work Orders under this PO */}
                                <div>
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                                    Work Orders &amp; 5-Level Unit Splits ({ord.work_orders.length})
                                  </p>
                                  {ord.work_orders.length === 0 ? (
                                    <p className="text-[11px] text-slate-500 italic">
                                      No work orders launched yet for this PO. Click <strong>BOM / Launch</strong> to check materials and start production.
                                    </p>
                                  ) : (
                                    <div className="space-y-1.5">
                                      {ord.work_orders.map((wo) => (
                                        <div
                                          key={wo.id}
                                          className="bg-white p-2.5 rounded-md border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2 text-xs"
                                        >
                                          <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-mono font-bold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                              {wo.work_order_number}
                                            </span>
                                            <span className="font-semibold text-slate-800">{wo.product_name}</span>
                                            <span className="text-[11px] text-slate-500">
                                              Done: <strong className="text-emerald-700">{wo.completed_quantity}</strong> / {wo.target_quantity} {wo.uom} ({wo.floor_progress_pct}% floor)
                                            </span>
                                            {wo.is_partial_split && (
                                              <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-sky-50 text-sky-700 border border-sky-200">
                                                Partial Split Active
                                              </span>
                                            )}
                                          </div>

                                          <div className="flex flex-wrap items-center gap-1.5">
                                            {[1, 2, 3, 4, 5].map((lvl) => {
                                              const sd = wo.stage_distribution?.[lvl] || { pending_qty: 0, rework_qty: 0, passed_qty: 0 };
                                              return (
                                                <span
                                                  key={lvl}
                                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                                                    sd.rework_qty > 0
                                                      ? 'bg-rose-50 border-rose-200 text-rose-700 font-bold'
                                                      : sd.pending_qty > 0
                                                      ? 'bg-sky-50 border-sky-200 text-sky-800 font-semibold'
                                                      : sd.passed_qty > 0
                                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                                      : 'bg-slate-50 border-slate-200 text-slate-400'
                                                  }`}
                                                >
                                                  L{lvl}: P{sd.pending_qty}/R{sd.rework_qty}/✓{sd.passed_qty}
                                                </span>
                                              );
                                            })}
                                            {onViewWorkOrder && (
                                              <button
                                                type="button"
                                                onClick={() => onViewWorkOrder(wo.id)}
                                                className="h-7 px-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded text-[11px] font-medium inline-flex items-center gap-1 ml-1"
                                              >
                                                Stages <ArrowRight className="h-3 w-3" />
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Pagination
                currentPage={ordersPagination.currentPage}
                totalPages={ordersPagination.totalPages}
                totalItems={ordersPagination.totalItems}
                pageSize={ordersPagination.pageSize}
                onPageChange={ordersPagination.setCurrentPage}
              />
            </>
          )
        ) : (
          /* TAB 2: WORK ORDERS & PARTIAL UNIT SPLIT BOARD */
          wosPagination.totalItems === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400">
              No work orders match your current filter.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/90 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="px-3.5 py-2.5">Work Order &amp; PO</th>
                      <th className="px-3.5 py-2.5">End Product</th>
                      <th className="px-3.5 py-2.5 text-center">Target</th>
                      <th className="px-3.5 py-2.5 text-center">Done</th>
                      <th className="px-3.5 py-2.5 text-center">Rework</th>
                      <th className="px-3.5 py-2.5 min-w-[160px]">Floor Progress</th>
                      <th className="px-3.5 py-2.5">L1 &rarr; L5 Unit Distribution (P=Pending, R=Rework, ✓=Passed)</th>
                      <th className="px-3.5 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {wosPagination.paginatedItems.map((wo) => (
                      <tr key={wo.id} className="hover:bg-slate-50/60">
                        <td className="px-3.5 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-900">{wo.work_order_number}</span>
                            {wo.is_partial_split && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-sky-50 text-sky-700 border border-sky-200">
                                Partial Split
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-500">
                            {wo.po_number} &bull; {wo.customer_name}
                          </p>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <p className="font-medium text-slate-900">{wo.product_name}</p>
                          <span className="font-mono text-[10px] text-slate-400">{wo.product_sku}</span>
                        </td>
                        <td className="px-3.5 py-2.5 text-center font-semibold text-slate-900">{wo.target_quantity}</td>
                        <td className="px-3.5 py-2.5 text-center font-bold text-emerald-700">{wo.completed_quantity}</td>
                        <td className="px-3.5 py-2.5 text-center font-semibold text-rose-600">{wo.rework_units}</td>
                        <td className="px-3.5 py-2.5">
                          <div className="flex items-center justify-between text-[10px] mb-1">
                            <span className="font-semibold text-emerald-700">{wo.completion_pct}% Done</span>
                            <span className="text-sky-700">{wo.floor_progress_pct}% Floor</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                            <div style={{ width: `${wo.completion_pct}%` }} className="bg-emerald-500 h-full" />
                            <div
                              style={{ width: `${Math.max(0, wo.floor_progress_pct - wo.completion_pct)}%` }}
                              className="bg-sky-400 h-full"
                            />
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5">
                          <div className="flex flex-wrap items-center gap-1">
                            {[1, 2, 3, 4, 5].map((lvl) => {
                              const sd = wo.stage_distribution?.[lvl] || { pending_qty: 0, rework_qty: 0, passed_qty: 0 };
                              return (
                                <span
                                  key={lvl}
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                                    sd.rework_qty > 0
                                      ? 'bg-rose-50 border-rose-200 text-rose-700 font-bold'
                                      : sd.pending_qty > 0
                                      ? 'bg-sky-50 border-sky-200 text-sky-800 font-semibold'
                                      : sd.passed_qty > 0
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                      : 'bg-slate-50 border-slate-200 text-slate-400'
                                  }`}
                                >
                                  L{lvl}: {sd.pending_qty}/{sd.rework_qty}/{sd.passed_qty}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          {onViewWorkOrder && (
                            <button
                              type="button"
                              onClick={() => onViewWorkOrder(wo.id)}
                              className="h-7 px-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded text-[11px] font-medium inline-flex items-center gap-1"
                            >
                              View Stages <ArrowRight className="h-3 w-3" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                currentPage={wosPagination.currentPage}
                totalPages={wosPagination.totalPages}
                totalItems={wosPagination.totalItems}
                pageSize={wosPagination.pageSize}
                onPageChange={wosPagination.setCurrentPage}
              />
            </>
          )
        )}
      </section>
    </div>
  );
}
