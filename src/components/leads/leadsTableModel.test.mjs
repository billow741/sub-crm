/**
 * 运行命令：node --test leadsTableModel.test.mjs
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  LEADS_PAGE_SIZE,
  clampPageIndex,
  nextSorting,
  pageCountOf,
  paginationLabel,
  paginationNav,
  sortIndicator,
  sortStateOf,
} from "./leadsTableModel.js";

const SORTABLE = ["name", "source", "status", "created_at"];

describe("pageCountOf 页数计算", () => {
  it("空数组 0 页", () => {
    assert.equal(pageCountOf(0), 0);
  });
  it("恰好 20 条 1 页、21 条 2 页", () => {
    assert.equal(pageCountOf(20), 1);
    assert.equal(pageCountOf(21), 2);
    assert.equal(pageCountOf(40), 2);
    assert.equal(pageCountOf(41), 3);
  });
  it("非法总数按 0、每页条数定版 20", () => {
    assert.equal(LEADS_PAGE_SIZE, 20);
    assert.equal(pageCountOf(-5), 0);
    assert.equal(pageCountOf(Number.NaN), 0);
  });
});

describe("clampPageIndex 页码钳制", () => {
  it("越界页钳到最后一页", () => {
    assert.equal(clampPageIndex(5, 21), 1);
    assert.equal(clampPageIndex(99, 100), 4);
  });
  it("负数页/非有限钳到 0", () => {
    assert.equal(clampPageIndex(-1, 100), 0);
    assert.equal(clampPageIndex(Number.NaN, 100), 0);
  });
  it("空数组恒 0、合法页原样", () => {
    assert.equal(clampPageIndex(3, 0), 0);
    assert.equal(clampPageIndex(0, 20), 0);
    assert.equal(clampPageIndex(1, 21), 1);
  });
});

describe("nextSorting / sortStateOf 三态切换", () => {
  it("无→升→降→无", () => {
    let sorting = [];
    sorting = nextSorting(sorting, "name", SORTABLE);
    assert.deepEqual(sorting, [{ id: "name", desc: false }]);
    assert.equal(sortStateOf(sorting, "name"), "asc");
    sorting = nextSorting(sorting, "name", SORTABLE);
    assert.deepEqual(sorting, [{ id: "name", desc: true }]);
    assert.equal(sortStateOf(sorting, "name"), "desc");
    sorting = nextSorting(sorting, "name", SORTABLE);
    assert.deepEqual(sorting, []);
    assert.equal(sortStateOf(sorting, "name"), null);
  });
  it("切新列替换旧列、未知列不改变", () => {
    const sorting = [{ id: "name", desc: true }];
    assert.deepEqual(nextSorting(sorting, "created_at", SORTABLE), [
      { id: "created_at", desc: false },
    ]);
    assert.deepEqual(nextSorting(sorting, "phone", SORTABLE), sorting);
    assert.equal(sortStateOf(sorting, "source"), null);
  });
});

describe("sortIndicator 指示文案/aria", () => {
  it("升/降/无三态", () => {
    assert.deepEqual(sortIndicator("asc"), {
      symbol: "↑",
      ariaSort: "ascending",
      label: "升序，点击切换为降序",
    });
    assert.equal(sortIndicator("desc").ariaSort, "descending");
    assert.equal(sortIndicator(null).symbol, "↕");
    assert.equal(sortIndicator(undefined).ariaSort, "none");
  });
});

describe("paginationLabel / paginationNav 分页文案", () => {
  it("正常页文案", () => {
    assert.equal(paginationLabel(0, 21), "第 1 / 2 页 · 共 21 条");
    assert.equal(paginationLabel(1, 21), "第 2 / 2 页 · 共 21 条");
    assert.equal(paginationLabel(0, 20), "第 1 / 1 页 · 共 20 条");
  });
  it("空数组与越界页文案钳制", () => {
    assert.equal(paginationLabel(0, 0), "共 0 条");
    assert.equal(paginationLabel(9, 21), "第 2 / 2 页 · 共 21 条");
    assert.equal(paginationLabel(-2, 21), "第 1 / 2 页 · 共 21 条");
  });
  it("边界禁用判定", () => {
    assert.deepEqual(paginationNav(0, 21), { canPrev: false, canNext: true });
    assert.deepEqual(paginationNav(1, 21), { canPrev: true, canNext: false });
    assert.deepEqual(paginationNav(0, 20), { canPrev: false, canNext: false });
    assert.deepEqual(paginationNav(0, 0), { canPrev: false, canNext: false });
  });
});
