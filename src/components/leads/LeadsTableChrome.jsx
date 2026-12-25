/**
 * LeadsTableChrome.jsx — 线索表表头/分页纯展示组件（隔离产出，未接生产）。
 * Tailwind 类名照现站口径：gray-50 表头、text-sm、primary-600。
 * 不持有状态：排序/页码全由 useLeadsTable 受控，组件只渲染与回调。
 */
import {
  LEADS_PAGE_SIZE,
  paginationLabel,
  paginationNav,
  sortIndicator,
} from "./leadsTableModel.js";

/**
 * 可排序表头单元格。props: label, state('asc'|'desc'|null), onToggle, className。
 * aria-sort 放在 th 上（语义要求），整格按钮可点，指示符升 ↑/降 ↓/无 ↕。
 */
export function SortableTh({ label, state, onToggle, className = "" }) {
  const indicator = sortIndicator(state);
  return (
    <th
      aria-sort={indicator.ariaSort}
      className={`bg-gray-50 px-4 py-3 text-left text-sm font-medium text-gray-700 ${className}`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-label={`${label}，${indicator.label}`}
        className="inline-flex min-h-[44px] items-center gap-1 hover:text-primary-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
      >
        <span>{label}</span>
        <span
          aria-hidden="true"
          className={state ? "text-primary-600" : "text-gray-400"}
        >
          {indicator.symbol}
        </span>
      </button>
    </th>
  );
}

/**
 * 分页条。props: pageIndex, pageCount, total, onPage(nextPageIndex)。
 * total<=20 仍显示总数行（二选一取显示）：筛选后条数是运营要确认的
 * 信息，藏掉会让人以为筛选没生效；此时上一页/下一页均禁用。
 * pageCount 入参只作参考，文案与可用性以 total 纯逻辑钳制为准，
 * 两者不一致时以 total 为准不拼错页。
 */
export function TablePagination({ pageIndex, pageCount, total, onPage }) {
  const nav = paginationNav(pageIndex, total, LEADS_PAGE_SIZE);
  const label = paginationLabel(pageIndex, total, LEADS_PAGE_SIZE);
  const buttonClass =
    "inline-flex min-h-[44px] items-center rounded-md border border-gray-300 px-3 text-sm text-gray-700 hover:text-primary-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-gray-700";
  return (
    <div
      data-page-count={pageCount}
      className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-gray-700"
    >
      <span aria-live="polite">{label}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={!nav.canPrev}
          onClick={() => onPage(pageIndex - 1)}
          className={buttonClass}
        >
          上一页
        </button>
        <button
          type="button"
          disabled={!nav.canNext}
          onClick={() => onPage(pageIndex + 1)}
          className={buttonClass}
        >
          下一页
        </button>
      </div>
    </div>
  );
}
