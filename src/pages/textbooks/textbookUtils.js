// 教材库纯逻辑工具（从 4288 行 Textbooks.jsx 抽出，可单测、无 React 依赖）。
import { DEFAULT_OUTLINES } from './textbookOutlines.js';

// 教材 code 只允许字母/数字/点/下划线/连字符，且不以分隔符开头。
// 拼 URL 前统一校验+编码，杜绝裸拼 code 串路径。
const BOOK_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export function isValidBookCode(code) {
  return typeof code === 'string' && BOOK_CODE_RE.test(code.trim());
}
export function encodeBookCode(code) {
  if (!isValidBookCode(code)) throw new Error(`教材代码不合法: ${code ?? ''}`);
  return encodeURIComponent(code.trim());
}
export function encodeUnitNum(num) {
  const n = Number(num);
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new Error(`单元编号不合法: ${num ?? ''}`);
  return String(n);
}

// 默认大纲只按 code 精确匹配；未知书返回 null，绝不套别册预设。
export function presetOutlineForBook(bookCode) {
  if (!bookCode) return null;
  const preset = DEFAULT_OUTLINES[bookCode];
  return preset ? preset.map((u) => ({ ...u })) : null;
}

export function makeOutlineItem(u) {
  return {
    ...u,
    selected: true,
    status: 'idle',
    vocabCount: 0,
    patternCount: 0,
    extraCount: 0,
    extractedData: null,
    sliceThumbs: null,
    sliceVerified: false,
    sliceCount: 0,
    errorMsg: '',
  };
}

// 知识点计数：vocab/patterns/grammar + extra_content 各数组。
export function contentCounts(data) {
  const extra = data?.extra_content && typeof data.extra_content === 'object' ? data.extra_content : {};
  const extraCount = Object.values(extra).reduce((acc, v) => acc + (Array.isArray(v) ? v.length : 0), 0);
  return {
    vocab: Array.isArray(data?.vocab) ? data.vocab.length : 0,
    patterns: Array.isArray(data?.patterns) ? data.patterns.length : 0,
    grammar: Array.isArray(data?.grammar) ? data.grammar.length : 0,
    extra: extraCount,
  };
}
export function isEmptyContent(data) {
  const c = contentCounts(data);
  return c.vocab + c.patterns + c.grammar + c.extra === 0;
}

// 知识点条目归一（教材库指针修复期）：content/suggest 的 vocab/patterns/
// grammar 混排字符串形与对象形（flag 开 suggest patterns 转
// {pattern,kp_id}、grammar 转 {point,kp_id}）。编辑面统一吃对象形，
// 字符串条目不再渲染空白/保存被丢；kp_id/from_unit 是 suggest 附带字段，
// 入编辑态即剥掉，防保存回写进 content 污染存量。
const stripSuggestFields = (item) => {
  const rest = { ...item };
  delete rest.kp_id;
  delete rest.from_unit;
  return rest;
};
export function normalizeVocab(list) {
  return (Array.isArray(list) ? list : []).map((v) => {
    if (typeof v === 'string') return { word: v };
    if (!v || typeof v !== 'object') return { word: '' };
    return { ...stripSuggestFields(v), word: v.word || v.term || '' };
  });
}
export function normalizePatterns(list) {
  return (Array.isArray(list) ? list : []).map((p) => {
    if (typeof p === 'string') return { pattern: p };
    if (!p || typeof p !== 'object') return { pattern: '' };
    return { ...stripSuggestFields(p), pattern: p.pattern || p.term || p.sentence || '' };
  });
}
export function normalizeGrammar(list) {
  return (Array.isArray(list) ? list : []).map((g) => {
    if (typeof g === 'string') return { point: g };
    if (!g || typeof g !== 'object') return { point: '' };
    return { ...stripSuggestFields(g), point: g.point || g.term || g.title || g.grammar || '' };
  });
}
export function normalizeContentLists(data) {
  return {
    vocab: normalizeVocab(data?.vocab),
    patterns: normalizePatterns(data?.patterns),
    grammar: normalizeGrammar(data?.grammar),
  };
}

// 切片上传真校验：HTTP 成功还不够，后端回的保存张数必须与发出张数一致。
// 兼容后端不同字段名（uploaded / pages_saved / saved / count 等）；
// 一个计数都拿不到 = 无法证实入库，按失败处理，不假成功。
export function verifySliceUpload(json, expected) {
  const d = json?.data ?? json ?? {};
  const candidates = [d.uploaded, d.pages_saved, d.saved, d.uploaded_count, d.count, json?.uploaded, json?.pages_saved];
  const found = candidates.find((v) => v !== undefined && v !== null && Number.isFinite(Number(v)));
  if (found === undefined) {
    throw new Error('切片上传响应未回保存张数，无法确认已入库');
  }
  const saved = Number(found);
  if (saved !== expected) {
    throw new Error(`切片只保存了 ${saved}/${expected} 张，未全部入库`);
  }
  return saved;
}

// commit 真校验：写入数必须等于提交数，且无 skipped。
export function verifyCommit(json, expected) {
  const d = json?.data ?? {};
  const written = Number(d.units_written);
  if (!Number.isFinite(written)) throw new Error('保存响应未回写入课时数，无法确认已入库');
  const skipped = Array.isArray(d.units_skipped) ? d.units_skipped : [];
  if (written !== expected || skipped.length > 0) {
    const detail = skipped.length ? `，跳过 ${skipped.length} 项` : '';
    throw new Error(`只写入 ${written}/${expected} 个课时${detail}，未全部入库`);
  }
  return written;
}

// 页码区间校验：倒序/零页/越界在发请求前拦下，不置 sliced。
export function validatePageRange(pageFrom, pageTo, pageOffset, totalPages) {
  const from = Number(pageFrom);
  const to = Number(pageTo);
  const offset = Number(pageOffset) || 0;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
    return `印刷页码区间不合法（${pageFrom}-${pageTo}）`;
  }
  if (totalPages > 0 && from + offset > totalPages) {
    return `起始页超出 PDF 总页数（PDF 第 ${from + offset} 页 / 共 ${totalPages} 页）`;
  }
  return '';
}

// 搜索过滤（书名/code/系列）+ 分页切片，纯函数便于复用两栏。
export function filterByQuery(items, query, fields) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return items;
  return items.filter((it) => fields.some((f) => String(it?.[f] ?? '').toLowerCase().includes(q)));
}
export function paginate(items, page, pageSize) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  return {
    page: safePage,
    totalPages,
    total: items.length,
    rows: items.slice((safePage - 1) * pageSize, safePage * pageSize),
  };
}
