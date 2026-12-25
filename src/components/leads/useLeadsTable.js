/**
 * useLeadsTable.js — CRM 线索表排序+分页 hook（隔离产出，未接生产）。
 *
 * 基于 @tanstack/react-table 9.3.7 v9 API（已对照包内类型核对）：
 * useTable + tableFeatures 只注册 rowSortingFeature/rowPaginationFeature
 * 与两个 row model、两个自定义 sortFn，不用 stockFeatures/legacy 桥，
 * 新库只进 Leads 路由 chunk（本文件只被 Leads 页 import 时成立）。
 *
 * 入参 filteredLeads：Echo 原页搜索+渠道+状态筛选后的数组。
 * 行渲染仍归原页：pageRows 是当前页原始 lead 对象数组，顺序即渲染顺序。
 */
import { useCallback, useMemo, useState } from "react";
import {
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";

import {
  LEADS_PAGE_SIZE,
  clampPageIndex,
  nextSorting,
  pageCountOf,
  sortStateOf,
} from "./leadsTableModel.js";

/** 可排序列 id（与表头 SortableTh 的 onToggle 传参一致）。 */
export const SORTABLE_COLUMN_IDS = ["name", "source", "status", "created_at"];

function isEmptyValue(value) {
  return value === null || value === undefined || value === "";
}

/**
 * 文本排序：空值排最后（升序口径，降序由 row model 反转），
 * 中文按拼音/笔画的 locale 序、数字段自然序；空值不报错、相对序稳定。
 */
function leadsTextSort(rowA, rowB, columnId) {
  const a = rowA.getValue(columnId);
  const b = rowB.getValue(columnId);
  const aEmpty = isEmptyValue(a);
  const bEmpty = isEmptyValue(b);
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  return String(a).localeCompare(String(b), "zh-Hans-CN", { numeric: true });
}

/** 时间排序：可解析时间按时间戳，空/畸形时间排最后（升序口径）。 */
function leadsDateSort(rowA, rowB, columnId) {
  const a = Date.parse(rowA.getValue(columnId));
  const b = Date.parse(rowB.getValue(columnId));
  const aBad = Number.isNaN(a);
  const bBad = Number.isNaN(b);
  if (aBad && bBad) return 0;
  if (aBad) return 1;
  if (bBad) return -1;
  return a - b;
}

const features = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns: { leadsText: leadsTextSort, leadsDate: leadsDateSort },
});

/**
 * 列定义只服务排序/分页，不渲染单元格（行渲染归原页）。
 * status 缺省按 'new'：用 accessorFn 取值，pageRows 仍是原始对象不复制。
 */
const columns = [
  { accessorKey: "name", sortFn: "leadsText" },
  { accessorKey: "source", sortFn: "leadsText" },
  {
    id: "status",
    accessorFn: (row) => row?.status ?? "new",
    sortFn: "leadsText",
  },
  { accessorKey: "created_at", sortFn: "leadsDate" },
];

export function useLeadsTable(filteredLeads) {
  const data = useMemo(
    () => (Array.isArray(filteredLeads) ? filteredLeads : []),
    [filteredLeads],
  );
  const total = data.length;
  const pageCount = pageCountOf(total);

  // 初始不排序（保持传入顺序）、每页 20 条，受控状态。
  const [sorting, setSorting] = useState([]);
  const [pagination, setPagination] = useState({
    pageIndex: 0,
    pageSize: LEADS_PAGE_SIZE,
  });

  // 数据变少导致当前页越界时钳到最后一页，不出现空白页。
  const safePageIndex = clampPageIndex(pagination.pageIndex, total);
  // render 期调整（React 推荐模式）：数据变少越界时同步钳页，不用 effect 级联渲染
  if (pagination.pageIndex !== safePageIndex) {
    setPagination((prev) => ({ ...prev, pageIndex: safePageIndex }));
  }

  const table = useTable({
    features,
    columns,
    data,
    state: {
      sorting,
      pagination: { pageIndex: safePageIndex, pageSize: LEADS_PAGE_SIZE },
    },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    // 页码由本 hook 钳制/重置，关掉库的自动重置避免与筛选 resetPage 打架。
    autoResetPageIndex: false,
  });

  const pageRows = table.getRowModel().rows.map((row) => row.original);

  const toggleSort = useCallback((columnId) => {
    setSorting((prev) => nextSorting(prev, columnId, SORTABLE_COLUMN_IDS));
  }, []);

  const sortState = useCallback(
    (columnId) => sortStateOf(sorting, columnId),
    [sorting],
  );

  const setPageIndex = useCallback(
    (next) => {
      setPagination((prev) => ({
        ...prev,
        pageIndex: clampPageIndex(next, total),
      }));
    },
    [total],
  );

  /** 筛选变化时 Echo 调用：回第一页（排序保持不变）。 */
  const resetPage = useCallback(() => {
    setPagination((prev) =>
      prev.pageIndex === 0 ? prev : { ...prev, pageIndex: 0 },
    );
  }, []);

  return {
    pageRows,
    sorting,
    toggleSort,
    sortState,
    pageIndex: safePageIndex,
    pageCount,
    total,
    setPageIndex,
    resetPage,
  };
}
