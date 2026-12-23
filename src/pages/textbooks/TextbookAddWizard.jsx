// 新增教材六步向导 v2（2026-12-23 Roger 改序定版施工，未部署）：
// ①基本信息 → ②PDF 切片识别 → ③结构确认（Unit/Lesson/Chapter/自定义）
// → ④AI 提取 → ⑤知识点确认 → ⑥发布。
// 全部复用教材库真接口（textbookApi.tb），不编造后端：
// - 建书/改结构/发布状态走 saveBook；结构确认逐节 addUnit/patchUnitTitle/deleteUnit；
// - 切片 R2 入库走 uploadUnitSlices + verifySliceUpload 真校验（接口按节存，
//   故第②步先本地渲染页图+识别结构，结构确认后第④步逐节上传校验）；
// - AI 提取走 previewUnit，只产本地草稿；知识点/发布走 commitUnits + verifyCommit。
// org 只读不变：本组件只在 canWrite（admin）时由 Textbooks.jsx 渲染。
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Book, Upload, Sparkles, Loader, Check, X, Trash2, Plus,
  ChevronLeft, ChevronRight, Save, AlertCircle, CheckCircle, Eye,
} from 'lucide-react';
import { tb } from './textbookApi';
import {
  contentCounts, isEmptyContent, verifySliceUpload, verifyCommit,
  validatePageRange, isValidBookCode, normalizeContentLists,
} from './textbookUtils';
import { showToast } from '../../components/toast';
import { parseBase64Payload } from '../../utils/imagePayload';

const STEPS = ['基本信息', 'PDF 切片识别', '结构确认', 'AI 提取', '知识点确认', '发布'];
const STRUCTURE_OPTIONS = [
  { value: 'unit', label: 'Unit 单元', prefix: 'Unit' },
  { value: 'lesson', label: 'Lesson 课', prefix: 'Lesson' },
  { value: 'chapter', label: 'Chapter 章', prefix: 'Chapter' },
  { value: 'custom', label: '自定义', prefix: 'Part' },
];
const prefixOf = (t) => STRUCTURE_OPTIONS.find((o) => o.value === t)?.prefix || 'Unit';
const inputCls = 'w-full min-h-10 rounded-[11px] border border-[#d7e1ef] bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-60';
const labelCls = 'block text-[13px] font-semibold text-gray-700 mb-1.5';
const hintCls = 'mt-1 text-xs leading-relaxed text-gray-400';
const btnCls = 'inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-[11px] border border-[#d7e1ef] bg-white px-4 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50';
const btnPriCls = 'inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-[11px] bg-brand-gradient px-5 text-sm font-bold text-white shadow-[0_4px_14px_rgba(29,111,184,0.28)] hover:opacity-95 disabled:opacity-50';
const btnSmCls = 'inline-flex min-h-10 items-center gap-1 whitespace-nowrap rounded-[10px] border border-[#d7e1ef] bg-white px-3 text-[13px] font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50';

function makeRow(u) {
  return {
    unit_number: u.unit_number,
    unit_title: u.unit_title || '',
    page_from: u.page_from,
    page_to: u.page_to,
    kind: u.kind || 'lesson', // lesson | review | workbook | front
    confidence: u.confidence || 'high', // high | low（低标「请核对」）
    status: 'idle', // idle|slicing|sliced|extracting|success|error
    sliceVerified: false,
    sliceCount: 0,
    sliceThumbs: null,
    extractedData: null,
    errorMsg: '',
  };
}

export default function TextbookAddWizard({ books, aiStatusText, aiConfigured, onClose, onDone }) {
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState('');
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState('');
  const [form, setForm] = useState({
    code: '', name: '', series: '', level: '', publisher: '', description: '',
    schema_type: 'general_english', workbook_align: '', target_age: '',
    status: 'draft', sort_order: '', cover_url: '',
  });
  const [createdCode, setCreatedCode] = useState('');
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pdfName, setPdfName] = useState('');
  const [totalPages, setTotalPages] = useState(0);
  const [pageOffset, setPageOffset] = useState(0);
  const [tocStart, setTocStart] = useState(2);
  const [tocEnd, setTocEnd] = useState(4);
  const [thumbs, setThumbs] = useState([]); // [{pdfPage,url,label}]
  const [detectMsg, setDetectMsg] = useState('');
  const [structureType, setStructureType] = useState('unit');
  const [customPrefix, setCustomPrefix] = useState('Part');
  const [rows, setRows] = useState([]);
  const [structureConfirmed, setStructureConfirmed] = useState(false);
  const [createdUnits, setCreatedUnits] = useState(() => new Set());
  const [bulkCount, setBulkCount] = useState(8);
  const [bulkPages, setBulkPages] = useState(4);
  const [bulkFromZero, setBulkFromZero] = useState(false);
  const [extractMode, setExtractMode] = useState('deep');
  const [kpUnit, setKpUnit] = useState(null);
  const [kpTab, setKpTab] = useState('vocab');
  const [warnAck, setWarnAck] = useState(false);
  const [published, setPublished] = useState(false);
  const [previewImg, setPreviewImg] = useState(null);
  const [tocFocus, setTocFocus] = useState('start'); // start|end：定位预览跟随哪个目录页字段
  const [tocPreview, setTocPreview] = useState(null); // {pdfPage,url}
  const [tocPreviewBusy, setTocPreviewBusy] = useState(false);
  const [printedOnPage, setPrintedOnPage] = useState(''); // 用户在图上读到的印刷页码，用于反推偏移
  const tocCacheRef = useRef(new Map());
  const tocSeqRef = useRef(0);
  const cancelRef = useRef(false);
  const runSeqRef = useRef(0);

  const existingSeries = useMemo(
    () => Array.from(new Set((books || []).map((b) => b.series).filter(Boolean))),
    [books],
  );
  const codeTaken = !createdCode && (books || []).some((b) => b.code === form.code.trim());
  const prefix = structureType === 'custom' ? (customPrefix.trim() || 'Part') : prefixOf(structureType);

  useEffect(() => {
    const onBeforeUnload = (e) => { if (dirty && !published) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty, published]);

  const touch = () => setDirty(true);
  const patchForm = (k, v) => { setForm((f) => ({ ...f, [k]: v })); touch(); };
  const patchRow = (idx, patch) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
    touch();
  };

  // ---------- ① 基本信息：先建书存草稿，不预猜结构 ----------
  const bookPayload = (overrides = {}) => ({
    code: form.code.trim(),
    name: form.name.trim(),
    series: form.series.trim(),
    structure_type: structureType === 'custom' ? 'chapter' : structureType,
    ...(form.level ? { level: form.level } : {}),
    ...(form.publisher.trim() ? { publisher: form.publisher.trim() } : {}),
    total_units: rows.length || 8,
    description: form.description || '',
    status: form.status || 'draft',
    ...(form.sort_order !== '' && Number.isFinite(Number(form.sort_order)) ? { sort_order: Number(form.sort_order) } : {}),
    ...(form.cover_url.trim() ? { cover_url: form.cover_url.trim() } : {}),
    content_schema: {
      type: form.schema_type || 'general_english',
      structure_type: structureType,
      ...(structureType === 'custom' ? { custom_prefix: prefix } : {}),
      ...(form.workbook_align ? { workbook_align: form.workbook_align } : {}),
      ...(form.target_age.trim() ? { target_age: form.target_age.trim() } : {}),
    },
    ...overrides,
  });

  const saveDraftBook = async () => {
    const code = form.code.trim();
    if (!code || !form.name.trim()) throw new Error('教材代码和书名必填');
    if (!isValidBookCode(code)) throw new Error('教材代码只能含字母、数字、点、下划线、连字符');
    if (codeTaken) throw new Error(`教材代码 ${code} 已存在，不能重复建书`);
    await tb.saveBook(createdCode || null, bookPayload());
    setCreatedCode(code);
    setSavedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
    setDirty(false);
    return code;
  };

  const handleSaveDraft = async () => {
    setBusy('save');
    try {
      await saveDraftBook();
      showToast('✅ 草稿已保存', 'success');
    } catch (e) {
      showToast('保存草稿失败：' + e.message, 'error');
    } finally { setBusy(''); }
  };

  // ---------- ② PDF 切片识别：本地渲染页图 + 目录/标题页识别 ----------
  const renderThumb = async (doc, pdfPage, scale = 0.5) => {
    const page = await doc.getPage(pdfPage);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.8));
    return blob ? URL.createObjectURL(blob) : '';
  };

  const clampPdfPage = (v) => Math.min(Math.max(1, Number(v) || 1), totalPages || Number(v) || 1);
  const tocFocusPage = clampPdfPage(tocFocus === 'start' ? tocStart : tocEnd);
  const printedOf = (pdfPage) => pdfPage - pageOffset;
  const printedLabel = (pdfPage) => (printedOf(pdfPage) > 0 ? `印刷页 ${printedOf(pdfPage)}` : '前置页（无印刷页码）');

  // 目录页定位预览：起止字段聚焦/改值即渲染该 PDF 页大图，偏移改动只换算不重渲染
  useEffect(() => {
    if (!pdfDoc || step !== 2) return undefined;
    const page = tocFocusPage;
    const cached = tocCacheRef.current.get(page);
    if (cached) { setTocPreview({ pdfPage: page, url: cached }); return undefined; }
    const seq = ++tocSeqRef.current;
    setTocPreviewBusy(true);
    const timer = setTimeout(async () => {
      try {
        const url = await renderThumb(pdfDoc, page, 1.35);
        if (tocSeqRef.current !== seq) return;
        if (url) tocCacheRef.current.set(page, url);
        setTocPreview({ pdfPage: page, url });
      } catch { if (tocSeqRef.current === seq) setTocPreview({ pdfPage: page, url: '' }); }
      finally { if (tocSeqRef.current === seq) setTocPreviewBusy(false); }
    }, 180);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfDoc, step, tocFocus, tocStart, tocEnd, totalPages]);

  const stepTocPage = (delta) => {
    const next = clampPdfPage(tocFocusPage + delta);
    if (tocFocus === 'start') setTocStart(next); else setTocEnd(next);
    touch();
  };
  const applyPrintedOnPage = () => {
    const printed = Number(printedOnPage);
    if (!Number.isFinite(printed) || printed < 0) { showToast('先填图上看到的印刷页码', 'error'); return; }
    setPageOffset(Math.max(0, tocFocusPage - printed));
    touch();
    showToast(`偏移已按 PDF页 ${tocFocusPage} − 印刷页 ${printed} 设为 ${Math.max(0, tocFocusPage - printed)}`, 'success');
  };

  const scanKeywords = async (doc) => {
    const WORD_NUMS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
    const numPat = '\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty';
    const mainRe = new RegExp(`\\b(Unit|Lesson|Chapter|Story|Part)\\s*[:\\-#]?\\s*(${numPat})\\b`, 'i');
    const specialRe = new RegExp(`\\b(Review|Workbook|Welcome|Starter)(?:\\s*(${numPat}))?\\b`, 'i');
    const found = [];
    const counts = {};
    for (let p = 1; p <= doc.numPages; p += 1) {
      let text = '';
      try {
        const tc = await (await doc.getPage(p)).getTextContent();
        text = tc.items.map((it) => it.str).join(' ');
      } catch { /* 单页无文本层跳过 */ }
      const m = text.match(mainRe);
      const s = !m && text.match(specialRe);
      if (!m && !s) continue;
      const kindWord = (m ? m[1] : s[1]).toLowerCase();
      const raw = ((m ? m[2] : s[2]) || '').toLowerCase();
      const num = WORD_NUMS[raw] !== undefined ? WORD_NUMS[raw] : parseInt(raw, 10);
      const isSpecial = ['review', 'workbook', 'welcome', 'starter'].includes(kindWord);
      const unitNumber = isSpecial
        ? (kindWord === 'welcome' || kindWord === 'starter' ? 0 : (Number.isNaN(num) ? found.length + 1 : num))
        : num;
      if (Number.isNaN(unitNumber)) continue;
      const last = found[found.length - 1];
      if (last && (p - last.pdfPage < 2 || (last.unit_number === unitNumber && last.kind === (isSpecial ? kindWord : 'lesson')))) continue;
      const ident = m ? m[0] : s[0];
      const idx = text.indexOf(ident);
      const snippet = idx >= 0 ? text.slice(idx + ident.length, idx + ident.length + 45).trim().split(/[.?\n]/)[0].trim() : '';
      const title = snippet.length > 2 && snippet.length < 35 ? `${ident}: ${snippet}` : ident;
      if (!isSpecial) counts[kindWord] = (counts[kindWord] || 0) + 1;
      found.push({
        unit_number: unitNumber, unit_title: title, pdfPage: p,
        kind: isSpecial ? kindWord : 'lesson',
        confidence: snippet.length > 2 ? 'high' : 'low',
        structWord: isSpecial ? '' : kindWord,
      });
    }
    if (found.length === 0) return null;
    const dominant = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    const detectedType = ['unit', 'lesson', 'chapter'].includes(dominant) ? dominant : 'unit';
    const first = found[0];
    const offset = Math.max(0, first.pdfPage - (first.unit_number === 0 ? 2 : 4));
    const outline = found.map((c, i) => {
      const next = found[i + 1];
      const pdfEnd = next ? next.pdfPage - 1 : Math.min(c.pdfPage + 5, doc.numPages);
      return makeRow({
        unit_number: c.unit_number, unit_title: c.unit_title,
        page_from: Math.max(1, c.pdfPage - offset), page_to: Math.max(1, pdfEnd - offset),
        kind: c.kind === 'lesson' ? 'lesson' : c.kind, confidence: c.confidence,
      });
    });
    return { outline, detectedType, offset };
  };

  const handleSelectPdf = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy('pdf');
    setDetectMsg('正在解析 PDF…');
    try {
      const pdfjsLib = await import('pdfjs-dist');
      const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
      const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      cancelRef.current = false;
      tocCacheRef.current.clear(); setTocPreview(null); setPrintedOnPage('');
      setPdfDoc(doc);
      setPdfName(file.name);
      setTotalPages(doc.numPages);
      setStructureConfirmed(false);
      // 探测目录页（前 15 页）
      let tocPage = 2;
      for (let p = 1; p <= Math.min(15, doc.numPages); p += 1) {
        try {
          const tc = await (await doc.getPage(p)).getTextContent();
          if (/(?:Table\s*of\s*Contents|Contents|Scope\s*&?\s*Sequence|Syllabus)/i.test(tc.items.map((it) => it.str).join(' '))) { tocPage = p; break; }
        } catch { /* 跳过 */ }
      }
      setTocStart(tocPage);
      setTocEnd(Math.min(doc.numPages, tocPage + 2));
      const samplePages = [...new Set([1, tocPage, Math.min(doc.numPages, tocPage + 2), Math.min(doc.numPages, 6), Math.min(doc.numPages, 10), doc.numPages])].sort((a, b) => a - b);
      const rendered = [];
      for (const p of samplePages) {
        rendered.push({ pdfPage: p, url: await renderThumb(doc, p), label: p === 1 ? '封面' : p === tocPage ? '目录' : '' });
      }
      setThumbs(rendered);
      setDetectMsg(`PDF 已加载：${file.name} · 共 ${doc.numPages} 页，正在识别目录与标题页…`);
      const scanned = await scanKeywords(doc);
      if (scanned) {
        setRows(scanned.outline);
        setStructureType(scanned.detectedType);
        setPageOffset(scanned.offset);
        const low = scanned.outline.filter((r) => r.confidence === 'low').length;
        setDetectMsg(`识别为按 ${prefixOf(scanned.detectedType)} 编排 · 共 ${scanned.outline.length} 节（Review/Workbook 已单独标出）${low ? `，其中 ${low} 节请核对` : ''}。下一步逐节确认标题与页码。`);
      } else {
        setDetectMsg('本地文本层未识别到章节标识：可用下方「AI 视觉识别目录」，或到下一步手动/批量建结构。');
      }
      touch();
    } catch (err) {
      showToast('加载 PDF 失败：' + err.message, 'error');
      setDetectMsg('');
    } finally { setBusy(''); }
  };

  const handleAiDetectToc = async () => {
    if (!pdfDoc || !createdCode) { showToast('请先在第①步保存草稿建书，再做 AI 目录识别', 'error'); return; }
    setBusy('detect');
    try {
      const fromP = Math.max(1, Number(tocStart) || 2);
      const toP = Math.min(totalPages, Math.max(fromP, Number(tocEnd) || fromP + 2));
      const canvases = [];
      let tocText = '';
      for (let p = fromP; p <= toP; p += 1) {
        const page = await pdfDoc.getPage(p);
        try {
          const tc = await page.getTextContent();
          const t = tc.items.map((it) => it.str).join(' ');
          if (t.trim()) tocText += `\n--- Page ${p} ---\n${t}`;
        } catch { /* 跳过 */ }
        const viewport = page.getViewport({ scale: 1.1 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        canvases.push(canvas);
      }
      let collage = null;
      if (canvases.length) {
        const cols = canvases.length <= 2 ? canvases.length : 2;
        const cellW = 640;
        const cellH = Math.round((canvases[0].height / canvases[0].width) * cellW);
        const cc = document.createElement('canvas');
        cc.width = cellW * cols;
        cc.height = cellH * Math.ceil(canvases.length / cols);
        const ctx = cc.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cc.width, cc.height);
        canvases.forEach((c, i) => ctx.drawImage(c, (i % cols) * cellW, Math.floor(i / cols) * cellH, cellW, cellH));
        const blob = await new Promise((res) => cc.toBlob(res, 'image/jpeg', 0.72));
        collage = await new Promise((res) => { const r = new FileReader(); r.onloadend = () => res(r.result); r.readAsDataURL(blob); });
      }
      const json = await tb.detectToc(createdCode, {
        text: tocText, images: collage ? [collage] : [],
        structure_type: structureType === 'custom' ? 'chapter' : structureType,
        book_name: form.name.trim(),
      });
      const units = json.data?.units || [];
      if (!units.length) throw new Error(json.error?.message || '未在目录页识别到课时列表');
      const detected = units.map((u, i) => makeRow({
        unit_number: u.unit_number !== undefined ? u.unit_number : i + 1,
        unit_title: (u.unit_title || '').trim() || `${prefix} ${u.unit_number ?? i + 1}`,
        page_from: parseInt(u.page_from, 10) || 4,
        page_to: parseInt(u.page_to, 10) || (parseInt(u.page_from, 10) + 3 || 7),
        kind: /review/i.test(u.unit_title || '') ? 'review' : /workbook/i.test(u.unit_title || '') ? 'workbook' : 'lesson',
        confidence: u.confidence === 'low' || !u.unit_title ? 'low' : 'high',
      }));
      for (let i = 0; i < detected.length - 1; i += 1) {
        if (detected[i + 1].page_from > detected[i].page_from) detected[i].page_to = detected[i + 1].page_from - 1;
      }
      setRows(detected);
      setStructureConfirmed(false);
      setDetectMsg(`AI 目录识别完成：共 ${detected.length} 节，请到下一步逐节核对。`);
      touch();
    } catch (err) {
      showToast('AI 目录识别失败：' + err.message, 'error');
    } finally { setBusy(''); }
  };

  // ---------- ③ 结构确认 ----------
  const allocation = useMemo(() => {
    const sorted = [...rows].sort((a, b) => a.page_from - b.page_from);
    const gaps = [];
    const overlaps = [];
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i].page_from > sorted[i - 1].page_to + 1) gaps.push(`${sorted[i - 1].page_to + 1}–${sorted[i].page_from - 1}`);
      if (sorted[i].page_from <= sorted[i - 1].page_to) overlaps.push(`${prefix} ${sorted[i].unit_number}`);
    }
    const dupNums = rows.length !== new Set(rows.map((r) => r.unit_number)).size;
    const badRange = rows.some((r) => !(r.page_from >= 1 && r.page_to >= r.page_from));
    return { gaps, overlaps, dupNums, badRange, lowCount: rows.filter((r) => r.confidence === 'low').length };
  }, [rows, prefix]);

  const switchStructure = (t) => {
    // 改选只换编号称呼，页码范围保留；标题里旧称呼前缀同步替换
    const oldPrefix = prefix;
    const newPrefix = t === 'custom' ? (customPrefix.trim() || 'Part') : prefixOf(t);
    setRows((prev) => prev.map((r) => ({
      ...r,
      unit_title: r.unit_title.replace(new RegExp(`^${oldPrefix}\\s+(\\d+)`, 'i'), `${newPrefix} $1`),
    })));
    setStructureType(t);
    setStructureConfirmed(false);
    touch();
  };

  const addRow = () => {
    const last = rows[rows.length - 1];
    const num = last ? Math.max(...rows.map((r) => r.unit_number)) + 1 : 1;
    const from = last ? last.page_to + 1 : 4;
    setRows((prev) => [...prev, makeRow({ unit_number: num, unit_title: `${prefix} ${num}`, page_from: from, page_to: from + 3 })]);
    setStructureConfirmed(false);
    touch();
  };

  const bulkAddRows = () => {
    const count = Math.max(1, Math.min(60, Number(bulkCount) || 8));
    const pages = Math.max(1, Number(bulkPages) || 4);
    const startNum = bulkFromZero ? 0 : 1;
    let from = rows.length ? rows[rows.length - 1].page_to + 1 : 4;
    const startIdx = rows.length ? Math.max(...rows.map((r) => r.unit_number)) + 1 : startNum;
    const added = [];
    for (let i = 0; i < count; i += 1) {
      const num = startIdx + i;
      added.push(makeRow({ unit_number: num, unit_title: num === 0 ? `${prefix} 0 / Intro` : `${prefix} ${num}`, page_from: from, page_to: from + pages - 1 }));
      from += pages;
    }
    setRows((prev) => [...prev, ...added]);
    setStructureConfirmed(false);
    touch();
  };

  const mergeRow = (idx) => {
    if (idx >= rows.length - 1) return;
    setRows((prev) => prev.filter((_, i) => i !== idx + 1).map((r, i) => (
      i === idx ? { ...r, page_to: prev[idx + 1].page_to, sliceVerified: false, status: r.extractedData ? 'success' : 'idle' } : r
    )));
    setStructureConfirmed(false);
    touch();
  };

  const splitRow = (idx) => {
    const r = rows[idx];
    if (r.page_to - r.page_from < 1) { showToast('本节只有 1 页，不能拆分', 'error'); return; }
    const mid = r.page_from + Math.floor((r.page_to - r.page_from) / 2);
    const newNum = Math.max(...rows.map((x) => x.unit_number)) + 1;
    setRows((prev) => [
      ...prev.slice(0, idx),
      { ...r, page_to: mid, sliceVerified: false },
      makeRow({ unit_number: newNum, unit_title: `${prefix} ${newNum}`, page_from: mid + 1, page_to: r.page_to }),
      ...prev.slice(idx + 1),
    ]);
    setStructureConfirmed(false);
    touch();
  };

  const deleteRow = async (idx) => {
    const r = rows[idx];
    if (!confirm(`删除 ${prefix} ${r.unit_number}「${r.unit_title}」？${createdUnits.has(r.unit_number) ? '已建目录将一并删除。' : ''}`)) return;
    if (createdCode && createdUnits.has(r.unit_number)) {
      setBusy('structure');
      try {
        await tb.deleteUnit(createdCode, r.unit_number);
        setCreatedUnits((prev) => { const s = new Set(prev); s.delete(r.unit_number); return s; });
      } catch (e) {
        showToast('删除目录失败：' + e.message, 'error');
        setBusy('');
        return;
      }
      setBusy('');
    }
    setRows((prev) => prev.filter((_, i) => i !== idx));
    setStructureConfirmed(false);
    touch();
  };

  const confirmStructure = async () => {
    if (!createdCode) throw new Error('请先在第①步保存草稿建书');
    if (rows.length === 0) throw new Error('结构为空：请先识别或手动新增至少一节');
    if (allocation.dupNums) throw new Error('编号重复，请改号后再确认');
    if (allocation.badRange) throw new Error('有节页码范围不合法（起始页须 ≥1 且不大于结束页）');
    if (allocation.overlaps.length) throw new Error(`页码重叠：${allocation.overlaps.join('、')}，请调整后再确认`);
    if (allocation.gaps.length && !confirm(`有未分配页码（第 ${allocation.gaps.join('、')} 页）。带遗漏页确认结构？`)) {
      throw new Error('已取消：请先把遗漏页分配到各节');
    }
    await tb.saveBook(createdCode, bookPayload({ total_units: rows.length }));
    const nextCreated = new Set(createdUnits);
    for (const r of rows) {
      if (!nextCreated.has(r.unit_number)) {
        await tb.addUnit(createdCode, r.unit_number, r.unit_title || `${prefix} ${r.unit_number}`);
        nextCreated.add(r.unit_number);
      } else {
        await tb.patchUnitTitle(createdCode, r.unit_number, r.unit_title || `${prefix} ${r.unit_number}`);
      }
    }
    setCreatedUnits(nextCreated);
    setStructureConfirmed(true);
    setSavedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
    setDirty(false);
  };

  // ---------- ④ AI 提取：逐节切片上传校验 → previewUnit 只产草稿 ----------
  const renderUnitPages = async (row) => {
    const pdfStart = row.page_from + pageOffset;
    const pdfEnd = Math.min(row.page_to + pageOffset, totalPages);
    const thumbsOut = [];
    const slices = [];
    for (let pg = pdfStart; pg <= pdfEnd; pg += 1) {
      const page = await pdfDoc.getPage(pg);
      const viewport = page.getViewport({ scale: 1.2 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
      if (!blob) throw new Error(`第 ${pg - pageOffset} 页渲染失败`);
      thumbsOut.push({ url: URL.createObjectURL(blob), pageNum: pg - pageOffset, blob });
      const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
      const parsed = parseBase64Payload(dataUrl);
      slices.push({ page: pg - pageOffset, content_base64: parsed.data, content_type: parsed.mime });
    }
    return { thumbsOut, slices, pdfStart, pdfEnd };
  };

  const extractRows = async (onlyIdx = null, sliceOnly = false) => {
    if (!pdfDoc) { showToast('请先在第②步上传整本 PDF', 'error'); return; }
    if (!structureConfirmed) { showToast('请先在第③步确认结构', 'error'); return; }
    const indices = onlyIdx !== null
      ? [onlyIdx]
      : rows.map((r, i) => (sliceOnly ? (r.sliceVerified ? -1 : i) : (r.status === 'success' ? -1 : i))).filter((i) => i !== -1);
    if (indices.length === 0) { showToast(sliceOnly ? '各节切图均已验证入库' : '各节已提取完毕，可逐节重新提取', 'info'); return; }
    cancelRef.current = false;
    const runSeq = ++runSeqRef.current;
    setBusy(sliceOnly ? 'slice' : 'extract');
    let ok = 0;
    let fail = 0;
    try {
      for (const idx of indices) {
        if (cancelRef.current || runSeq !== runSeqRef.current) break;
        const row = rows[idx];
        try {
          const rangeErr = validatePageRange(row.page_from, row.page_to, pageOffset, totalPages);
          if (rangeErr) throw new Error(rangeErr);
          patchRow(idx, { status: 'slicing', errorMsg: '' });
          const { thumbsOut, slices, pdfStart, pdfEnd } = await renderUnitPages(row);
          if (cancelRef.current || runSeq !== runSeqRef.current) break;
          const upJson = await tb.uploadUnitSlices(createdCode, row.unit_number, slices);
          verifySliceUpload(upJson, slices.length);
          patchRow(idx, { sliceVerified: true, sliceCount: slices.length, sliceThumbs: thumbsOut, status: 'sliced' });
          if (sliceOnly) { ok += 1; continue; }
          patchRow(idx, { status: 'extracting' });
          const fd = new FormData();
          let unitText = '';
          for (let pg = pdfStart; pg <= pdfEnd; pg += 1) {
            try {
              const tc = await (await pdfDoc.getPage(pg)).getTextContent();
              const s = tc.items.map((it) => it.str).filter(Boolean).join(' ');
              if (s.trim()) unitText += `\n[Page ${pg - pageOffset}]: ${s}`;
            } catch { /* 跳过 */ }
          }
          if (unitText.trim()) fd.append('unit_text', unitText.trim());
          if (extractMode === 'deep') {
            thumbsOut.forEach((t) => fd.append('images', t.blob, `page-${String(t.pageNum).padStart(2, '0')}.jpg`));
          } else {
            const imgs = await Promise.all(thumbsOut.map((t) => new Promise((res, rej) => {
              const img = new Image();
              img.onload = () => res(img);
              img.onerror = rej;
              img.src = t.url;
            })));
            const cols = imgs.length <= 2 ? imgs.length : imgs.length <= 4 ? 2 : 4;
            const singleW = 800;
            const singleH = (imgs[0].naturalHeight / imgs[0].naturalWidth) * singleW;
            const cc = document.createElement('canvas');
            cc.width = singleW * cols;
            cc.height = singleH * Math.ceil(imgs.length / cols);
            const ctx = cc.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, cc.width, cc.height);
            imgs.forEach((img, i) => ctx.drawImage(img, (i % cols) * singleW, Math.floor(i / cols) * singleH, singleW, singleH));
            const collageBlob = await new Promise((res) => cc.toBlob(res, 'image/jpeg', 0.85));
            fd.append('ai_vision', collageBlob, 'ai_vision.jpg');
          }
          fd.append('content_schema', JSON.stringify(bookPayload().content_schema));
          const json = await tb.previewUnit(createdCode, row.unit_number, fd);
          if (runSeq !== runSeqRef.current) return;
          const d = json.data;
          if (!d || isEmptyContent(d)) throw new Error('AI 未提取到知识点（空结果不覆盖）');
          patchRow(idx, {
            status: 'success', errorMsg: '',
            extractedData: {
              unit_number: row.unit_number,
              unit_title: d.unit_title || row.unit_title,
              page_from: row.page_from, page_to: row.page_to,
              ...normalizeContentLists(d),
              extra_content: d.extra_content || {},
            },
          });
          ok += 1;
        } catch (e) {
          fail += 1;
          patchRow(idx, { status: 'error', errorMsg: e?.message || '处理失败' });
        }
      }
      if (cancelRef.current) showToast(`已中断：成功 ${ok} 节、失败 ${fail} 节，再次点击只处理未成功节`, 'info');
      else if (fail) showToast(`完成但有失败：成功 ${ok} 节、失败 ${fail} 节，可逐节重试`, 'error');
      else showToast(sliceOnly ? `✅ 切片上传校验完成（${ok} 节）` : `✅ AI 提取完成（${ok} 节），下一步核对知识点`, 'success');
    } finally {
      if (runSeq === runSeqRef.current) setBusy('');
    }
  };

  // ---------- ⑤ 知识点确认 / ⑥ 发布 ----------
  const commitRows = async (targetRows) => {
    const ready = targetRows.map((r) => {
      const data = r.extractedData || { vocab: [], patterns: [], grammar: [], extra_content: {} };
      return {
        unit_number: r.unit_number,
        unit_title: r.unit_title || data.unit_title || `${prefix} ${r.unit_number}`,
        page_from: r.page_from, page_to: r.page_to, page_offset: pageOffset,
        ...normalizeContentLists(data),
        extra_content: {
          ...(data.extra_content || {}),
          page_from: r.page_from, page_to: r.page_to, page_offset: pageOffset,
          page_count: r.sliceCount || (r.page_to - r.page_from + 1),
        },
      };
    });
    const empty = ready.filter((u) => isEmptyContent(u));
    if (empty.length && !confirm(`以下 ${empty.length} 节没有知识点（${prefix} ${empty.map((u) => u.unit_number).join('、')}），保存将以空内容覆盖这些节。确定继续？`)) {
      throw new Error('已取消保存（空覆盖未确认）');
    }
    const json = await tb.commitUnits(createdCode, ready);
    return verifyCommit(json, ready.length);
  };

  const saveKpUnit = async () => {
    const row = rows.find((r) => r.unit_number === kpUnit) || rows[0];
    if (!row) return;
    setBusy('kp');
    try {
      const written = await commitRows([row]);
      setDirty(false);
      showToast(`✅ ${prefix} ${row.unit_number} 知识点已保存（${written} 节）`, 'success');
    } catch (e) {
      showToast('保存知识点失败：' + e.message, 'error');
    } finally { setBusy(''); }
  };

  const checklist = useMemo(() => {
    const sliced = rows.filter((r) => r.sliceVerified).length;
    const extracted = rows.filter((r) => r.extractedData && !isEmptyContent(r.extractedData)).length;
    const failed = rows.filter((r) => r.status === 'error').length;
    return [
      { ok: Boolean(createdCode && form.name.trim()), warn: false, text: createdCode ? `基本信息完整，代码 ${createdCode} 未重复` : '基本信息未保存建书' },
      { ok: structureConfirmed, warn: false, text: structureConfirmed ? `${rows.length} 节结构已确认建目录` : '结构尚未确认' },
      { ok: rows.length > 0 && sliced === rows.length, warn: sliced > 0, text: `切片已验证入库 ${sliced}/${rows.length} 节` },
      { ok: rows.length > 0 && extracted === rows.length, warn: extracted > 0, text: `知识点已提取 ${extracted}/${rows.length} 节` },
      { ok: allocation.lowCount === 0, warn: allocation.lowCount > 0, text: allocation.lowCount ? `${allocation.lowCount} 节标题待核对，发布后练习锚点可能偏` : '无待核对标题' },
      { ok: failed === 0, warn: failed > 0, text: failed ? `${failed} 节提取/切片失败` : '无失败节' },
      { ok: allocation.gaps.length === 0, warn: allocation.gaps.length > 0, text: allocation.gaps.length ? `未分配页码：第 ${allocation.gaps.join('、')} 页` : '页码全部分配、无遗漏' },
    ];
  }, [createdCode, form.name, structureConfirmed, rows, allocation]);
  const hardBlocked = checklist.slice(0, 2).some((c) => !c.ok);
  const hasWarn = checklist.some((c) => !c.ok);

  const publish = async () => {
    if (hardBlocked) { showToast('基本信息与结构确认未完成，不能发布', 'error'); return; }
    if (hasWarn && !warnAck) { showToast('发布清单有警告：请先勾选「带警告发布」确认', 'error'); return; }
    setBusy('publish');
    try {
      const written = await commitRows(rows);
      await tb.saveBook(createdCode, bookPayload({ status: 'active', total_units: rows.length }));
      setForm((f) => ({ ...f, status: 'active' }));
      setPublished(true);
      setDirty(false);
      showToast(`🎉 已发布上架（${written} 节）`, 'success');
      onDone?.(createdCode);
    } catch (e) {
      showToast('发布失败：' + e.message, 'error');
    } finally { setBusy(''); }
  };

  const completion = useMemo(() => {
    let score = 0;
    if (createdCode) score += 20;
    if (pdfDoc) score += 15;
    if (structureConfirmed) score += 20;
    if (rows.length) score += Math.round(20 * rows.filter((r) => r.extractedData).length / rows.length);
    if (rows.length) score += Math.round(15 * rows.filter((r) => r.sliceVerified).length / rows.length);
    if (published) score = 100;
    return Math.min(100, score);
  }, [createdCode, pdfDoc, structureConfirmed, rows, published]);

  const goNext = async () => {
    setBusy('next');
    try {
      if (step === 1) await saveDraftBook();
      if (step === 2 && rows.length === 0 && !confirm('尚未识别到结构，下一步将手动/批量建结构。继续？')) return;
      if (step === 3) await confirmStructure();
      if (step === 4 && rows.some((r) => !r.extractedData) && !confirm('还有节未提取知识点，下一步只能核对已提取节。继续？')) return;
      setStep((s) => Math.min(6, s + 1));
      if (step === 4 && kpUnit === null && rows.length) setKpUnit(rows[0].unit_number);
    } catch (e) {
      showToast(e.message, 'error');
    } finally { setBusy(''); }
  };

  const requestClose = () => {
    if (busy === 'extract' || busy === 'slice') {
      if (!confirm('批量处理进行中，关闭将中断当前任务。确定关闭？')) return;
      cancelRef.current = true;
      runSeqRef.current += 1;
      onClose();
      return;
    }
    if (dirty && !published && !confirm('有未保存修改，关闭将丢失（已建书草稿保留在教材库）。确定关闭？')) return;
    onClose();
  };

  const nextLabel = ['保存草稿，下一步：PDF 切片识别', '下一步：结构确认', '确认结构，下一步：AI 提取', '下一步：知识点确认', '下一步：发布'][step - 1];

  const kpRow = rows.find((r) => r.unit_number === kpUnit) || rows[0];
  const kpData = kpRow?.extractedData || { vocab: [], patterns: [], grammar: [] };
  const patchKpList = (listName, list) => {
    const idx = rows.findIndex((r) => r.unit_number === kpRow.unit_number);
    patchRow(idx, { extractedData: { ...(kpRow.extractedData || {}), [listName]: list } });
  };
  const kpTabs = [
    { key: 'vocab', label: `核心词汇 ${(kpData.vocab || []).length}`, add: { word: '', translation: '', is_core: true, page: '' } },
    { key: 'patterns', label: `重点句型 ${(kpData.patterns || []).length}`, add: { pattern: '', translation: '', is_core: true, page: '' } },
    { key: 'grammar', label: `语法焦点 ${(kpData.grammar || []).length}`, add: { point: '', example: '', is_core: true, page: '' } },
  ];

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#eef2f8]">
      {/* 顶栏 */}
      <div className="sticky top-0 z-10 flex min-h-14 flex-wrap items-center gap-3 border-b border-[#dde5f0] bg-white px-4 py-2 sm:px-6">
        <span className="bg-brand-gradient bg-clip-text font-extrabold text-transparent">SunnyBridge</span>
        <b className="text-[17px] text-gray-900">新增教材</b>
        <span className="rounded-full border border-[#d7e1ef] bg-[#f7f9fc] px-3 py-1 text-xs text-gray-500">
          {published ? '已发布上架' : savedAt ? `草稿已保存 · ${savedAt}` : '草稿未保存'}{dirty && !published ? ' · 未保存修改 ●' : ''}
        </span>
        <div className="flex-1" />
        <span className="hidden items-center gap-1.5 rounded-full border border-[#d7e1ef] bg-[#f7f9fc] px-3 py-1 text-xs text-gray-500 sm:inline-flex" title={aiStatusText}>
          <span className={`h-2 w-2 rounded-full ${aiConfigured ? 'bg-success-600' : 'bg-amber-500'}`} />
          {aiConfigured ? 'AI 模型已连接' : 'AI 模型未配置'}
        </span>
        <button type="button" className={btnSmCls} onClick={requestClose} aria-label="关闭向导"><X className="h-4 w-4" /> 关闭</button>
      </div>

      <div className="mx-auto max-w-[1240px] px-3 pb-28 pt-5 sm:px-[18px]">
        {/* 步骤条 */}
        <div className="mb-4 grid grid-cols-3 gap-2 lg:grid-cols-6" role="list" aria-label="新增教材步骤">
          {STEPS.map((label, i) => {
            const n = i + 1;
            const state = n < step || published ? 'done' : n === step ? 'on' : 'todo';
            return (
              <button
                key={label} type="button" disabled={n > step && !createdCode}
                onClick={() => { if (n < step) setStep(n); }}
                className={`min-h-10 rounded-[14px] border bg-white px-1 py-2.5 text-center text-[13px] ${state === 'on' ? 'border-primary-500 font-bold text-primary-700 shadow-[0_4px_16px_rgba(47,143,232,0.13)]' : state === 'done' ? 'border-[#dde5f0] text-emerald-700' : 'border-[#dde5f0] text-gray-400'}`}
              >
                <span className={`mx-auto mb-1 grid h-7 w-7 place-items-center rounded-full font-bold ${state === 'on' ? 'bg-brand-gradient text-white' : state === 'done' ? 'bg-emerald-100 text-emerald-700' : 'bg-[#e8eef7]'}`}>
                  {state === 'done' ? <Check className="h-4 w-4" /> : n}
                </span>
                {n} {label}
              </button>
            );
          })}
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[1fr_340px]">
          <main className="min-w-0 rounded-2xl border border-[#dde5f0] bg-white p-4 shadow-[0_1px_3px_rgba(22,35,58,0.05)] sm:p-5">
            {step === 1 && (
              <section>
                <h2 className="text-[19px] font-bold text-gray-900">① 基本信息</h2>
                <p className="mb-4 mt-1 text-[13px] leading-relaxed text-gray-500">先建书存草稿，不用预先猜有几个 Unit——结构等 PDF 切片识别后再定。</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className={labelCls} htmlFor="wz-code">教材代码 <span className="text-red-500">*</span></label>
                    <input id="wz-code" className={inputCls} value={form.code} disabled={Boolean(createdCode)} onChange={(e) => patchForm('code', e.target.value)} placeholder="如 OLG-1 / EU-L4" />
                    <p className={hintCls}>{codeTaken ? <span className="font-bold text-red-600">代码已存在，不能重复建书</span> : '唯一，建后不可改；WB 用 -WB 后缀，不与主教材互通'}</p>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-name">书名 <span className="text-red-500">*</span></label>
                    <input id="wz-name" className={inputCls} value={form.name} onChange={(e) => patchForm('name', e.target.value)} placeholder="如 Let's Go 1" />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-series">系列</label>
                    <input id="wz-series" className={inputCls} list="wz-series-options" value={form.series} onChange={(e) => patchForm('series', e.target.value)} placeholder="如 Everybody Up" />
                    <datalist id="wz-series-options">
                      {existingSeries.map((s) => <option key={s} value={s} />)}
                      <option value="Everybody Up" /><option value="Oxford Phonics World" /><option value="自然拼读 (Phonics)" /><option value="Wonders" /><option value="Reach Higher" /><option value="剑桥少儿英语" />
                    </datalist>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-level">级别（CEFR）</label>
                    <select id="wz-level" className={inputCls} value={form.level} onChange={(e) => patchForm('level', e.target.value)}>
                      <option value="">未设置</option><option>Pre-A1</option><option>A1</option><option>A1+</option><option>A2</option><option>B1</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-status">状态</label>
                    <select id="wz-status" className={inputCls} value={form.status} onChange={(e) => patchForm('status', e.target.value)}>
                      <option value="draft">草稿 draft</option><option value="active">上架 active</option><option value="archived">下架 archived</option>
                    </select>
                    <p className={hintCls}>向导默认草稿，第⑥步发布才上架</p>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-sort">排序 sort_order</label>
                    <input id="wz-sort" type="number" className={inputCls} value={form.sort_order} onChange={(e) => patchForm('sort_order', e.target.value)} placeholder="留空不写" />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-schema">AI 提取方案 / 教材体系</label>
                    <select id="wz-schema" className={inputCls} value={form.schema_type} onChange={(e) => patchForm('schema_type', e.target.value)}>
                      <option value="general_english">综合英语（词汇、句型、语法）</option>
                      <option value="phonics">自然拼读（字母音素、拼读生词、视读词）</option>
                      <option value="graded_reader">分级阅读 / 绘本</option>
                      <option value="grammar">专项语法</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-wb">配套练习册对齐</label>
                    <select id="wz-wb" className={inputCls} value={form.workbook_align} onChange={(e) => patchForm('workbook_align', e.target.value)}>
                      <option value="">未设置（不写回默认值）</option>
                      <option value="page">按页码对齐</option>
                      <option value="unit">按单元对齐</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-age">目标年龄 / 年级</label>
                    <input id="wz-age" className={inputCls} value={form.target_age} onChange={(e) => patchForm('target_age', e.target.value)} placeholder="如 5-12 岁" />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-pub">出版社</label>
                    <input id="wz-pub" className={inputCls} value={form.publisher} onChange={(e) => patchForm('publisher', e.target.value)} placeholder="留空不写" />
                  </div>
                </div>
                <div className="mt-4">
                  <label className={labelCls} htmlFor="wz-desc">简介</label>
                  <textarea id="wz-desc" rows={2} className={inputCls} value={form.description} onChange={(e) => patchForm('description', e.target.value)} />
                </div>
                <div className="mt-4">
                  <label className={labelCls} htmlFor="wz-cover">封面 cover_url</label>
                  <input id="wz-cover" className={inputCls} value={form.cover_url} onChange={(e) => patchForm('cover_url', e.target.value)} placeholder="封面图 URL，留空用系列默认封面" />
                  <p className={hintCls}>也可从 PDF 首页自动取（第②步上传后点封面页图「设为封面」需后端回写，当前先填 URL）</p>
                </div>
              </section>
            )}

            {step === 2 && (
              <section>
                <h2 className="text-[19px] font-bold text-gray-900">② PDF 切片识别</h2>
                <p className="mb-4 mt-1 text-[13px] leading-relaxed text-gray-500">整本 PDF 在浏览器内切成页图，自动识别目录与标题页：按什么编排、有多少节、每节从哪页到哪页。切图按节存 R2，结构确认后在第④步逐节上传并校验张数。</p>
                <label className="block cursor-pointer rounded-2xl border-[1.5px] border-dashed border-[#9fc3ea] bg-[#f2f8ff] p-6 text-center text-primary-700 hover:bg-[#e8f3ff]">
                  <Upload className="mx-auto mb-2 h-6 w-6" />
                  <b>{pdfDoc ? `✓ ${pdfName} · ${totalPages} 页（点击换一本，旧识别作废）` : '选择整本 PDF 上传'}</b>
                  <span className="mt-1 block text-xs text-gray-500">任务绑定本书 {createdCode || form.code}，切走不串；点页图放大核对</span>
                  <input type="file" accept="application/pdf" className="hidden" onChange={handleSelectPdf} />
                </label>
                {busy === 'pdf' && <p className="mt-3 flex items-center gap-2 text-sm text-gray-500"><Loader className="h-4 w-4 animate-spin" />解析识别中…</p>}
                {thumbs.length > 0 && (
                  <div className="mt-4 grid grid-cols-3 gap-2.5 sm:grid-cols-6">
                    {thumbs.map((t) => (
                      <button key={t.pdfPage} type="button" onClick={() => setPreviewImg({ url: t.url, title: `PDF 第 ${t.pdfPage} 页` })} className="relative overflow-hidden rounded-[10px] border border-[#d7e1ef] bg-white">
                        {t.url ? <img src={t.url} alt={`PDF 第 ${t.pdfPage} 页`} className="aspect-[3/4] w-full object-cover" /> : <span className="grid aspect-[3/4] place-items-center text-xs text-gray-400">页图</span>}
                        <span className="absolute left-1.5 top-1.5 rounded-md bg-slate-900/80 px-1.5 py-0.5 text-[11px] text-white">{t.pdfPage}</span>
                        {t.label && <span className="absolute inset-x-1.5 bottom-1.5 rounded-md bg-[#e3f0ff]/95 py-0.5 text-[11px] font-semibold text-primary-700">{t.label}</span>}
                      </button>
                    ))}
                  </div>
                )}
                {detectMsg && (
                  <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[14px] border border-[#cfe4fa] bg-[#f2f8ff] p-4">
                    <span className="text-[26px] font-extrabold leading-none text-primary-700">{rows.length || '—'}</span>
                    <p className="min-w-[220px] flex-1 text-sm leading-relaxed text-gray-700">{detectMsg}</p>
                    {rows.length > 0 && <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${allocation.lowCount ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700'}`}>{allocation.lowCount ? `${allocation.lowCount} 节请核对` : '置信度 高'}</span>}
                  </div>
                )}
                <div className="mt-4 grid gap-3 sm:grid-cols-4">
                  <div>
                    <label className={labelCls} htmlFor="wz-toc-from">目录起始页（PDF 页）</label>
                    <input id="wz-toc-from" type="number" min="1" max={totalPages || undefined} className={`${inputCls} ${tocFocus === 'start' ? 'ring-2 ring-primary-500' : ''}`} value={tocStart} onFocus={() => setTocFocus('start')} onChange={(e) => { setTocFocus('start'); setTocStart(e.target.value); }} />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-toc-to">目录结束页</label>
                    <input id="wz-toc-to" type="number" min="1" max={totalPages || undefined} className={`${inputCls} ${tocFocus === 'end' ? 'ring-2 ring-primary-500' : ''}`} value={tocEnd} onFocus={() => setTocFocus('end')} onChange={(e) => { setTocFocus('end'); setTocEnd(e.target.value); }} />
                  </div>
                  <div>
                    <label className={labelCls} htmlFor="wz-offset">页码偏移（PDF页−印刷页）</label>
                    <input id="wz-offset" type="number" min="0" className={inputCls} value={pageOffset} onChange={(e) => { setPageOffset(Math.max(0, Number(e.target.value) || 0)); touch(); }} />
                  </div>
                  <div className="flex items-end">
                    <button type="button" className={btnCls} disabled={!pdfDoc || busy === 'detect'} onClick={handleAiDetectToc}>
                      {busy === 'detect' ? <Loader className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} AI 视觉识别目录
                    </button>
                  </div>
                </div>
                {pdfDoc && (
                  <div className="mt-4 rounded-[14px] border border-[#cfe4fa] bg-white p-4">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <b className="text-sm text-gray-900">目录页定位预览</b>
                      <span className="rounded-full bg-[#e3f0ff] px-2.5 py-1 text-xs font-bold text-primary-700">
                        {tocFocus === 'start' ? '起始页' : '结束页'} · PDF 第 {tocFocusPage} 页
                      </span>
                      <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-700">
                        偏移 {pageOffset} → {printedLabel(tocFocusPage)}
                      </span>
                      <div className="flex-1" />
                      <button type="button" className={btnSmCls} disabled={tocFocusPage <= 1} onClick={() => stepTocPage(-1)}><ChevronLeft className="h-4 w-4" /> 上一页</button>
                      <button type="button" className={btnSmCls} disabled={tocFocusPage >= totalPages} onClick={() => stepTocPage(1)}>下一页 <ChevronRight className="h-4 w-4" /></button>
                      <button type="button" className={btnSmCls} onClick={() => { setTocStart(tocFocusPage); setTocFocus('start'); touch(); }}>设为起始</button>
                      <button type="button" className={btnSmCls} onClick={() => { setTocEnd(tocFocusPage); setTocFocus('end'); touch(); }}>设为结束</button>
                    </div>
                    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_250px]">
                      <button type="button" className="relative block w-full overflow-hidden rounded-xl border border-[#d7e1ef] bg-[#f7fafd]"
                        onClick={() => tocPreview?.url && setPreviewImg({ url: tocPreview.url, title: `目录${tocFocus === 'start' ? '起始' : '结束'}页 · PDF 第 ${tocFocusPage} 页 · ${printedLabel(tocFocusPage)}（偏移 ${pageOffset}）` })}>
                        {tocPreviewBusy && <span className="absolute inset-0 z-10 grid place-items-center bg-white/70 text-sm text-gray-500"><Loader className="h-5 w-5 animate-spin" /></span>}
                        {tocPreview?.url
                          ? <img src={tocPreview.url} alt={`PDF 第 ${tocFocusPage} 页`} className="mx-auto max-h-[560px] w-auto object-contain" />
                          : <span className="grid min-h-[320px] place-items-center text-sm text-gray-400">页图渲染中…</span>}
                        <span className="absolute left-2 top-2 rounded-md bg-slate-900/80 px-2 py-1 text-xs font-bold text-white">PDF {tocFocusPage}</span>
                        <span className="absolute bottom-2 right-2 rounded-md bg-emerald-600/90 px-2 py-1 text-xs font-bold text-white">{printedLabel(tocFocusPage)}</span>
                      </button>
                      <div className="space-y-3 text-[13px] leading-relaxed text-gray-600">
                        <p>看图页脚/页角印的页码，应等于 <b className="text-emerald-700">{printedOf(tocFocusPage) > 0 ? printedOf(tocFocusPage) : '无（前置页）'}</b>；对不上就改偏移，或在下面填图上读到的印刷页码反推。</p>
                        <p>目录范围：PDF {clampPdfPage(tocStart)}–{clampPdfPage(tocEnd)} 页<br />对应{printedLabel(clampPdfPage(tocStart))} – {printedLabel(clampPdfPage(tocEnd))}</p>
                        {Number(tocEnd) < Number(tocStart) && <p className="font-semibold text-amber-700">结束页小于起始页，AI 识别时会按起始页起算，请核对。</p>}
                        <div>
                          <label className={labelCls} htmlFor="wz-printed-on-page">图上印刷页码</label>
                          <div className="flex gap-2">
                            <input id="wz-printed-on-page" type="number" min="0" className={inputCls} value={printedOnPage} onChange={(e) => setPrintedOnPage(e.target.value)} placeholder="如 1" />
                            <button type="button" className={btnCls} onClick={applyPrintedOnPage}>反推偏移</button>
                          </div>
                          <p className={hintCls}>偏移 = PDF页 − 印刷页，改完上方换算实时更新。</p>
                        </div>
                        <p className="text-xs text-gray-400">点大图可全屏放大；改起始/结束页数字，预览自动定位到那一页。</p>
                      </div>
                    </div>
                  </div>
                )}
                <p className={hintCls}>识别不准没关系：下一步可改编排方式、标题与页码范围，也可新增/合并/拆分/重新识别。</p>
              </section>
            )}

            {step === 3 && (
              <section>
                <h2 className="text-[19px] font-bold text-gray-900">③ 结构确认</h2>
                <p className="mb-4 mt-1 text-[13px] leading-relaxed text-gray-500">先确认编排方式，再逐节核对标题与页码范围；确认后才建目录，AI 提取按此结构逐节跑。</p>
                <span className={labelCls}>编排方式（识别错了直接切换，编号称呼跟着变，页码范围保留）</span>
                <div className="flex gap-1 rounded-xl bg-[#edf1f7] p-1" role="radiogroup" aria-label="编排方式">
                  {STRUCTURE_OPTIONS.map((o) => (
                    <button key={o.value} type="button" role="radio" aria-checked={structureType === o.value} onClick={() => switchStructure(o.value)}
                      className={`min-h-10 flex-1 rounded-[9px] px-1 text-sm ${structureType === o.value ? 'bg-white font-bold text-primary-700 shadow-[0_2px_8px_rgba(23,35,59,0.08)]' : 'text-gray-500'}`}>
                      {o.label}
                    </button>
                  ))}
                </div>
                {structureType === 'custom' && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls} htmlFor="wz-prefix">自定义称呼前缀</label>
                      <input id="wz-prefix" className={inputCls} value={customPrefix} onChange={(e) => { setCustomPrefix(e.target.value); touch(); }} placeholder="如 Part / Module" />
                    </div>
                    <p className="self-end text-xs leading-relaxed text-gray-500">两级结构（如 Chapter 下分 Lesson）：先建章、章内再分课，练习与反馈锚到最细一级；此处每行即最细一级。</p>
                  </div>
                )}
                <h3 className="mb-2 mt-5 flex flex-wrap items-center gap-2 text-[15px] font-bold text-gray-900">
                  共 {rows.length} 节
                  {rows.length > 0 && (allocation.gaps.length === 0 && allocation.overlaps.length === 0
                    ? <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-700">页码无遗漏</span>
                    : <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">{allocation.gaps.length ? `遗漏页 ${allocation.gaps.join('、')}` : ''}{allocation.overlaps.length ? ` 重叠 ${allocation.overlaps.join('、')}` : ''}</span>)}
                  {structureConfirmed && <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-700">已建目录</span>}
                </h3>
                <div className="space-y-2">
                  {rows.map((r, idx) => (
                    <div key={`${r.unit_number}-${idx}`} className="flex flex-wrap items-center gap-2 rounded-xl border border-[#e2e9f3] p-2.5">
                      <span className="w-[86px] shrink-0 text-sm font-bold text-gray-800">{prefix} {r.unit_number}</span>
                      <input aria-label={`${prefix} ${r.unit_number} 标题`} className={`${inputCls} min-w-[140px] flex-1`} value={r.unit_title}
                        onChange={(e) => { patchRow(idx, { unit_title: e.target.value, confidence: 'high' }); setStructureConfirmed(false); }} />
                      <span className="flex items-center gap-1 text-sm text-gray-500">
                        第
                        <input aria-label="起始页" type="number" min="0" className="min-h-10 w-[68px] rounded-[10px] border border-[#d7e1ef] px-2 py-1.5 text-sm" value={r.page_from}
                          onChange={(e) => { patchRow(idx, { page_from: Number(e.target.value), sliceVerified: false }); setStructureConfirmed(false); }} />
                        –
                        <input aria-label="结束页" type="number" min="0" className="min-h-10 w-[68px] rounded-[10px] border border-[#d7e1ef] px-2 py-1.5 text-sm" value={r.page_to}
                          onChange={(e) => { patchRow(idx, { page_to: Number(e.target.value), sliceVerified: false }); setStructureConfirmed(false); }} />
                        页
                      </span>
                      {r.kind === 'review' && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">复习课</span>}
                      {r.kind === 'workbook' && <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-bold text-purple-700">Workbook</span>}
                      {r.confidence === 'low'
                        ? <span className="text-xs font-bold text-amber-700">请核对</span>
                        : <span className="text-xs text-emerald-600">识别 ✓</span>}
                      <span className="text-xs text-gray-400">{createdUnits.has(r.unit_number) ? '已录入目录' : '待录入'}</span>
                      <button type="button" className={btnSmCls} disabled={idx >= rows.length - 1} onClick={() => mergeRow(idx)} title="与下一节合并">合并</button>
                      <button type="button" className={btnSmCls} onClick={() => splitRow(idx)}>拆分</button>
                      <button type="button" className="grid min-h-10 w-10 place-items-center rounded-[10px] text-gray-400 hover:bg-red-50 hover:text-red-600" onClick={() => deleteRow(idx)} aria-label={`删除 ${prefix} ${r.unit_number}`}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  {rows.length === 0 && <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-500">暂无结构：回第②步识别，或用下方新增/批量建。</p>}
                </div>
                <div className="mt-4 flex flex-wrap items-end gap-2">
                  <button type="button" className={btnSmCls} onClick={addRow}><Plus className="h-4 w-4" /> 新增一节</button>
                  <button type="button" className={btnSmCls} onClick={() => setStep(2)}>重新识别</button>
                  <span className="mx-1 hidden h-8 w-px bg-gray-200 sm:block" />
                  <label className="text-xs text-gray-500">批量建
                    <input type="number" min="1" max="60" className="ml-1 min-h-10 w-[64px] rounded-[10px] border border-[#d7e1ef] px-2 text-sm" value={bulkCount} onChange={(e) => setBulkCount(e.target.value)} /> 节
                  </label>
                  <label className="text-xs text-gray-500">每节
                    <input type="number" min="1" className="ml-1 min-h-10 w-[64px] rounded-[10px] border border-[#d7e1ef] px-2 text-sm" value={bulkPages} onChange={(e) => setBulkPages(e.target.value)} /> 页
                  </label>
                  <label className="flex min-h-10 items-center gap-1.5 text-xs text-gray-600">
                    <input type="checkbox" checked={bulkFromZero} onChange={(e) => setBulkFromZero(e.target.checked)} /> 含 0 号（如 {prefix} 0）
                  </label>
                  <button type="button" className={btnSmCls} onClick={bulkAddRows}>批量建</button>
                </div>
              </section>
            )}

            {step === 4 && (
              <section>
                <h2 className="text-[19px] font-bold text-gray-900">④ AI 提取</h2>
                <p className="mb-4 mt-1 text-[13px] leading-relaxed text-gray-500">按确认好的结构逐节切片上传校验，再 AI 提取；只产草稿，不直写正式内容，失败明说原因、可逐节重试。{aiStatusText}</p>
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <select aria-label="提取模式" className="min-h-10 rounded-[11px] border border-[#d7e1ef] bg-white px-3 text-sm" value={extractMode} onChange={(e) => setExtractMode(e.target.value)}>
                    <option value="deep">深度全量提取（推荐）</option>
                    <option value="fast">极速概览（拼图）</option>
                  </select>
                  <button type="button" className={btnCls} disabled={Boolean(busy)} onClick={() => extractRows(null, true)}>
                    {busy === 'slice' ? <Loader className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} 全部切片上传校验
                  </button>
                  <button type="button" className={btnPriCls} disabled={Boolean(busy)} onClick={() => extractRows(null, false)}>
                    {busy === 'extract' ? <Loader className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} 全部 AI 提取
                  </button>
                  {busy && <button type="button" className={btnCls} onClick={() => { cancelRef.current = true; }}>中断</button>}
                </div>
                <div className="divide-y divide-[#edf1f7]">
                  {rows.map((r, idx) => {
                    const c = r.extractedData ? contentCounts(r.extractedData) : null;
                    return (
                      <div key={`${r.unit_number}-${idx}`} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                        {r.status === 'success' ? <CheckCircle className="h-5 w-5 text-emerald-600" />
                          : r.status === 'error' ? <AlertCircle className="h-5 w-5 text-red-500" />
                          : (r.status === 'slicing' || r.status === 'extracting') ? <Loader className="h-5 w-5 animate-spin text-primary-600" />
                          : <span className="grid h-5 w-5 place-items-center rounded-full border border-gray-300 text-[11px] text-gray-400">○</span>}
                        <span className="min-w-[180px] flex-1">
                          <b>{prefix} {r.unit_number}</b> {r.unit_title}
                          <span className="block text-xs text-gray-500">
                            {r.status === 'success' && c ? `提取完成 · 词汇 ${c.vocab} / 句型 ${c.patterns} / 语法 ${c.grammar}${r.sliceVerified ? ` · 切图 ${r.sliceCount} 张已入库` : ''}`
                              : r.status === 'slicing' ? '切片上传校验中…'
                              : r.status === 'extracting' ? 'AI 提取中…'
                              : r.status === 'sliced' ? `切图 ${r.sliceCount} 张已验证入库，待提取`
                              : r.status === 'error' ? <span className="font-semibold text-red-600">失败：{r.errorMsg}</span>
                              : '待提取'}
                          </span>
                        </span>
                        {r.sliceThumbs?.length > 0 && (
                          <button type="button" className={btnSmCls} onClick={() => setPreviewImg({ url: r.sliceThumbs[0].url, title: `${prefix} ${r.unit_number} 第 ${r.sliceThumbs[0].pageNum} 页` })}>
                            <Eye className="h-4 w-4" /> 页图
                          </button>
                        )}
                        <button type="button" className={btnSmCls} disabled={Boolean(busy)} onClick={() => extractRows(idx, false)}>
                          {r.status === 'success' || r.status === 'error' ? '重新 AI 提取本节' : '提取本节'}
                        </button>
                      </div>
                    );
                  })}
                  {rows.length === 0 && <p className="py-4 text-sm text-gray-500">暂无结构，请回第③步确认。</p>}
                </div>
              </section>
            )}

            {step === 5 && (
              <section>
                <h2 className="text-[19px] font-bold text-gray-900">⑤ 知识点确认</h2>
                <p className="mb-4 mt-1 text-[13px] leading-relaxed text-gray-500">逐节逐条核对后保存；空覆盖须显式确认，防误删。</p>
                <div className="mb-4 flex flex-wrap gap-2">
                  {rows.map((r) => (
                    <button key={r.unit_number} type="button" onClick={() => setKpUnit(r.unit_number)}
                      className={`min-h-10 rounded-full px-3.5 text-[13px] ${kpRow?.unit_number === r.unit_number ? 'bg-brand-gradient font-bold text-white' : 'bg-[#edf1f7] text-gray-600'}`}>
                      {prefix} {r.unit_number}{r.extractedData ? '' : ' · 未提取'}
                    </button>
                  ))}
                </div>
                {kpRow ? (
                  <>
                    <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="知识点类型">
                      {kpTabs.map((t) => (
                        <button key={t.key} type="button" role="tab" aria-selected={kpTab === t.key} onClick={() => setKpTab(t.key)}
                          className={`min-h-10 rounded-full px-4 text-[13px] ${kpTab === t.key ? 'bg-brand-gradient font-bold text-white' : 'bg-[#edf1f7] text-gray-600'}`}>
                          {t.label}
                        </button>
                      ))}
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[560px] border-collapse text-[13px]">
                        <thead>
                          <tr className="text-left text-gray-400">
                            <th className="border-b border-[#edf1f7] px-2 py-2 font-semibold">核心</th>
                            <th className="border-b border-[#edf1f7] px-2 py-2 font-semibold">{kpTab === 'vocab' ? '英文' : kpTab === 'patterns' ? '句型' : '语法点'}</th>
                            <th className="border-b border-[#edf1f7] px-2 py-2 font-semibold">{kpTab === 'grammar' ? '例句' : '中文'}</th>
                            <th className="border-b border-[#edf1f7] px-2 py-2 font-semibold">页码</th>
                            <th className="border-b border-[#edf1f7] px-2 py-2" />
                          </tr>
                        </thead>
                        <tbody>
                          {(kpData[kpTab] || []).map((item, i) => {
                            const mainField = kpTab === 'vocab' ? 'word' : kpTab === 'patterns' ? 'pattern' : 'point';
                            const subField = kpTab === 'grammar' ? 'example' : 'translation';
                            const setItem = (patch) => patchKpList(kpTab, (kpData[kpTab] || []).map((x, j) => (j === i ? { ...x, ...patch } : x)));
                            return (
                              <tr key={i}>
                                <td className="border-b border-[#edf1f7] px-2 py-1.5">
                                  <button type="button" aria-label="切换核心标记" onClick={() => setItem({ is_core: !item.is_core })}
                                    className={`min-h-10 rounded-lg px-2 text-sm ${item.is_core ? 'bg-amber-100 font-bold text-amber-800' : 'bg-gray-100 text-gray-400'}`}>
                                    {item.is_core ? '★ 核心' : '☆ 普通'}
                                  </button>
                                </td>
                                <td className="border-b border-[#edf1f7] px-2 py-1.5">
                                  <input aria-label="英文" className="min-h-10 w-full min-w-[140px] rounded-[9px] border border-[#e2e9f3] px-2 text-sm" value={item[mainField] || ''} onChange={(e) => setItem({ [mainField]: e.target.value })} />
                                </td>
                                <td className="border-b border-[#edf1f7] px-2 py-1.5">
                                  <input aria-label="中文或例句" className="min-h-10 w-full min-w-[120px] rounded-[9px] border border-[#e2e9f3] px-2 text-sm" value={item[subField] || ''} onChange={(e) => setItem({ [subField]: e.target.value })} />
                                </td>
                                <td className="border-b border-[#edf1f7] px-2 py-1.5">
                                  <input aria-label="页码" className="min-h-10 w-[64px] rounded-[9px] border border-[#e2e9f3] px-2 text-sm" value={item.page ?? ''} onChange={(e) => setItem({ page: e.target.value })} />
                                </td>
                                <td className="border-b border-[#edf1f7] px-2 py-1.5">
                                  <button type="button" className="min-h-10 whitespace-nowrap px-2 text-[13px] font-semibold text-red-600 hover:underline"
                                    onClick={() => patchKpList(kpTab, (kpData[kpTab] || []).filter((_, j) => j !== i))}>
                                    删行
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                          {(kpData[kpTab] || []).length === 0 && (
                            <tr><td colSpan={5} className="px-2 py-4 text-gray-400">本节暂无{kpTab === 'vocab' ? '词汇' : kpTab === 'patterns' ? '句型' : '语法'}，可手动添加或回第④步提取。</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button type="button" className={btnSmCls} onClick={() => patchKpList(kpTab, [...(kpData[kpTab] || []), kpTabs.find((t) => t.key === kpTab).add])}>
                        <Plus className="h-4 w-4" /> 添加{kpTab === 'vocab' ? '词汇' : kpTab === 'patterns' ? '句型' : '语法'}
                      </button>
                      <button type="button" className={btnCls} disabled={busy === 'kp'} onClick={saveKpUnit}>
                        {busy === 'kp' ? <Loader className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} 保存本节修改
                      </button>
                    </div>
                  </>
                ) : <p className="text-sm text-gray-500">暂无结构，请回第③步确认。</p>}
              </section>
            )}

            {step === 6 && (
              <section>
                <h2 className="text-[19px] font-bold text-gray-900">⑥ 发布</h2>
                <p className="mb-4 mt-1 text-[13px] leading-relaxed text-gray-500">发布前清单核对；授权仍按在读学员，退课回收，WB 不互通，org 只读不下 PDF。</p>
                <div className="divide-y divide-[#edf1f7]">
                  {checklist.map((c) => (
                    <div key={c.text} className="flex min-h-10 items-center gap-2.5 py-2.5 text-sm">
                      {c.ok ? <CheckCircle className="h-5 w-5 shrink-0 text-emerald-600" /> : <AlertCircle className={`h-5 w-5 shrink-0 ${c.warn ? 'text-amber-500' : 'text-red-500'}`} />}
                      <span className={c.ok ? 'text-gray-700' : 'font-semibold text-gray-800'}>{c.text}</span>
                    </div>
                  ))}
                </div>
                {hasWarn && !hardBlocked && !published && (
                  <label className="mt-4 flex min-h-10 items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                    <input type="checkbox" className="mt-0.5" checked={warnAck} onChange={(e) => setWarnAck(e.target.checked)} />
                    清单有警告，我确认带警告发布（警告节后续可在教材库补提取/核对）
                  </label>
                )}
                {hardBlocked && <p className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">基本信息或结构确认未完成，硬拦发布：请回前面步骤补齐。</p>}
                <div className="mt-5 flex flex-wrap gap-2">
                  <button type="button" className={btnPriCls} disabled={busy === 'publish' || hardBlocked || published} onClick={publish}>
                    {busy === 'publish' ? <Loader className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                    {published ? '已发布上架' : '确认发布上架'}
                  </button>
                  {published && <button type="button" className={btnCls} onClick={onClose}>完成，回到教材库</button>}
                </div>
              </section>
            )}
          </main>

          {/* 右侧常驻预览 + 完成度 */}
          <aside className="rounded-2xl border border-[#dde5f0] bg-white p-5 shadow-[0_1px_3px_rgba(22,35,58,0.05)]">
            <h2 className="text-[17px] font-bold text-gray-900">预览</h2>
            <p className="mb-3 mt-0.5 text-xs text-gray-400">学生/家长端看到的样子</p>
            <div className="rounded-[14px] border-[1.5px] border-dashed border-[#b9cbe2] bg-[#f7fbff] px-3 py-8 text-center">
              {form.cover_url.trim()
                ? <img src={form.cover_url.trim()} alt="教材封面" className="mx-auto mb-2 max-h-40 rounded-lg object-contain" />
                : <Book className="mx-auto mb-2 h-8 w-8 text-primary-300" />}
              <b className="block text-lg text-primary-700">{form.name.trim() || '未命名教材'}</b>
              <span className="mt-2 inline-flex flex-wrap justify-center gap-1.5">
                {form.level && <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-700">{form.level}</span>}
                <span className="rounded-full bg-[#e3f0ff] px-2.5 py-0.5 text-xs font-bold text-primary-700">{rows.length} {prefix}s</span>
              </span>
            </div>
            {[
              ['代码', form.code.trim() || '—'],
              ['系列', form.series.trim() || '—'],
              ['编排', STRUCTURE_OPTIONS.find((o) => o.value === structureType)?.label || structureType],
              ['节数', rows.length],
              ['切片', totalPages ? `${totalPages} 页 PDF · 已入库 ${rows.filter((r) => r.sliceVerified).length} 节` : '未上传'],
              ['知识点', rows.length ? `已提取 ${rows.filter((r) => r.extractedData).length}/${rows.length} 节` : '—'],
              ['状态', published ? '已上架 active' : form.status],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-3 border-b border-[#edf1f7] py-2.5 text-[13px]">
                <span className="text-gray-500">{k}</span><b className="text-right text-gray-800">{v}</b>
              </div>
            ))}
            <h3 className="mb-2 mt-4 text-sm font-bold text-gray-900">完成度</h3>
            <div className="h-2 overflow-hidden rounded-full bg-[#e8eef7]" role="progressbar" aria-valuenow={completion} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-brand-gradient transition-all" style={{ width: `${completion}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-gray-400">{completion}%{published ? ' · 已发布' : ` · 当前第 ${step} 步：${STEPS[step - 1]}`}</p>
            <h3 className="mb-1 mt-4 text-sm font-bold text-gray-900">识别结果</h3>
            {[
              ['编排方式', prefix],
              ['待核对', `${allocation.lowCount} 节`],
              ['遗漏页', allocation.gaps.length ? allocation.gaps.join('、') : '无'],
            ].map(([k, v]) => (
              <div key={k} className="flex items-center justify-between border-b border-[#edf1f7] py-2.5 text-[13px]">
                <span className="text-gray-500">{k}</span><b className="text-gray-800">{v}</b>
              </div>
            ))}
          </aside>
        </div>
      </div>

      {/* 底部常驻条 */}
      <div className="fixed inset-x-0 bottom-0 z-10 flex flex-wrap items-center gap-2 border-t border-[#dde5f0] bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
        <button type="button" className={`${btnCls} ${step === 1 ? 'invisible' : ''}`} disabled={Boolean(busy)} onClick={() => setStep((s) => Math.max(1, s - 1))}>
          <ChevronLeft className="h-4 w-4" /> 上一步
        </button>
        <span className="hidden text-xs text-gray-400 sm:block">{dirty && !published ? '未保存修改 ● 离开会提醒' : savedAt ? `草稿已保存 ${savedAt}` : ''}</span>
        <div className="flex-1" />
        <button type="button" className={btnCls} disabled={Boolean(busy) || published} onClick={handleSaveDraft}>
          {busy === 'save' ? <Loader className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} 保存草稿
        </button>
        {step < 6 && (
          <button type="button" className={btnPriCls} disabled={Boolean(busy)} onClick={goNext}>
            {busy === 'next' ? <Loader className="h-4 w-4 animate-spin" /> : null} {nextLabel} <ChevronRight className="h-4 w-4" />
          </button>
        )}
      </div>

      {previewImg && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-900/70 p-4" onClick={() => setPreviewImg(null)}>
          <figure className="max-h-[92vh] max-w-3xl rounded-2xl bg-white p-2" onClick={(e) => e.stopPropagation()}>
            <img src={previewImg.url} alt={previewImg.title} className="max-h-[85vh] w-auto rounded-xl object-contain" />
            <figcaption className="flex items-center justify-between px-2 py-2 text-xs font-bold text-gray-600">
              {previewImg.title}
              <button type="button" className={btnSmCls} onClick={() => setPreviewImg(null)}><X className="h-4 w-4" /> 关闭</button>
            </figcaption>
          </figure>
        </div>
      )}
    </div>
  );
}
