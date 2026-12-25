/**
 * leadsTableModel.js — CRM 线索表分页/排序纯逻辑（隔离产出，未接生产）。
 * 零依赖、纯函数；hook 与展示组件共用，避免页码口径两处漂移。
 */

/** 每页条数（派单定版）。 */
export const LEADS_PAGE_SIZE = 20;

function cleanTotal(total) {
  return Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
}

function cleanPageSize(pageSize) {
  return Number.isFinite(pageSize) && pageSize > 0
    ? Math.floor(pageSize)
    : LEADS_PAGE_SIZE;
}

/** 总页数：空数组为 0 页（不是 1 页），恰好整除不虚增一页。 */
export function pageCountOf(total, pageSize = LEADS_PAGE_SIZE) {
  const count = cleanTotal(total);
  if (count === 0) return 0;
  return Math.ceil(count / cleanPageSize(pageSize));
}

/**
 * 页码钳制（0 基）：负数/非有限数钳到 0，越界钳到最后一页；
 * 空数组恒为 0。数据变少时靠它避免空白页。
 */
export function clampPageIndex(pageIndex, total, pageSize = LEADS_PAGE_SIZE) {
  const pages = pageCountOf(total, pageSize);
  if (pages === 0) return 0;
  if (!Number.isFinite(pageIndex) || pageIndex < 0) return 0;
  return Math.min(Math.floor(pageIndex), pages - 1);
}

/**
 * 排序三态切换：无 → 升序 → 降序 → 无（恢复传入顺序）。
 * 单列排序：切到新列时旧列排序被替换。未知列 id 原样返回当前排序。
 */
export function nextSorting(sorting, columnId, sortableIds) {
  const current = Array.isArray(sorting) ? sorting : [];
  if (!sortableIds.includes(columnId)) return current;
  const active = current.find((item) => item && item.id === columnId);
  if (!active) return [{ id: columnId, desc: false }];
  if (!active.desc) return [{ id: columnId, desc: true }];
  return [];
}

/** 某列当前排序状态：'asc' | 'desc' | null。 */
export function sortStateOf(sorting, columnId) {
  const current = Array.isArray(sorting) ? sorting : [];
  const active = current.find((item) => item && item.id === columnId);
  if (!active) return null;
  return active.desc ? "desc" : "asc";
}

/**
 * 排序指示：符号（升 ↑ / 降 ↓ / 无 ↕）+ aria-sort 值 + 读屏文案。
 * aria-sort 只在 th 上有意义，组件据此渲染。
 */
export function sortIndicator(state) {
  if (state === "asc") {
    return { symbol: "↑", ariaSort: "ascending", label: "升序，点击切换为降序" };
  }
  if (state === "desc") {
    return { symbol: "↓", ariaSort: "descending", label: "降序，点击取消排序" };
  }
  return { symbol: "↕", ariaSort: "none", label: "未排序，点击升序" };
}

/**
 * 分页文案：「第 x / y 页 · 共 n 条」；空数组为「共 0 条」。
 * 入参先钳制，越界页码不会拼出不存在的页。
 */
export function paginationLabel(pageIndex, total, pageSize = LEADS_PAGE_SIZE) {
  const count = cleanTotal(total);
  if (count === 0) return "共 0 条";
  const pages = pageCountOf(count, pageSize);
  const current = clampPageIndex(pageIndex, count, pageSize);
  return `第 ${current + 1} / ${pages} 页 · 共 ${count} 条`;
}

/** 上一页/下一页可用性（边界禁用，不假装可点）。 */
export function paginationNav(pageIndex, total, pageSize = LEADS_PAGE_SIZE) {
  const pages = pageCountOf(total, pageSize);
  const current = clampPageIndex(pageIndex, total, pageSize);
  return {
    canPrev: pages > 0 && current > 0,
    canNext: pages > 0 && current < pages - 1,
  };
}
