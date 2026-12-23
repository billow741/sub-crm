import { useState, useEffect, useRef } from 'react';
import { 
  Book, FileText, Upload, Sparkles, Loader, CheckCircle, XCircle, 
  Trash2, Plus, Edit3, Save, Eye, RefreshCw, AlertCircle, 
  ExternalLink, Layers, ChevronLeft, ChevronRight, Check, X, ArrowRight, CheckCheck, BookOpen, Camera
} from 'lucide-react';
import { aiSettingsOps, getUserRole } from '../store/api';
import { tb } from './textbooks/textbookApi';
import { presetOutlineForBook, makeOutlineItem, contentCounts, isEmptyContent, verifySliceUpload, verifyCommit, validatePageRange, filterByQuery, paginate, isValidBookCode, normalizeContentLists } from './textbooks/textbookUtils';
import { LoadErrorBanner, PaginationBar } from './textbooks/TextbookWidgets';
import TextbookAddWizard from './textbooks/TextbookAddWizard';
import { Card, CardHeader, CardContent } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import AiSettingsModal from '../components/AiSettingsModal';
import { showToast } from '../components/toast';
import { parseBase64Payload } from '../utils/imagePayload';

export default function Textbooks() {
  // 核心数据状态
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedBookCode, setSelectedBookCode] = useState(null);
  const [bookUnits, setBookUnits] = useState([]);
  const [loadingUnits, setLoadingUnits] = useState(false);
  const [selectedUnitNum, setSelectedUnitNum] = useState(null);
  const [unitDetail, setUnitDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  // 加载失败显式状态（与空态区分，失败不冒充无数据）
  const [booksError, setBooksError] = useState('');
  const [unitsError, setUnitsError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [pagesError, setPagesError] = useState('');
  const [detailLoaded, setDetailLoaded] = useState(false);
  // 搜索分页（教材栏 / 单元栏）
  const [bookQuery, setBookQuery] = useState('');
  const [bookPage, setBookPage] = useState(1);
  const [unitQuery, setUnitQuery] = useState('');
  const [unitPage, setUnitPage] = useState(1);
  // org 只读口径：写操作仅 admin；org（及其余非 admin）隐藏全部写入口与 AI 设置
  const userRole = getUserRole() || '';
  const canWrite = userRole === 'admin';
  const readOnly = !canWrite;
  // 竞态序号：切书/切单元递增，迟到响应与旧单元提取结果一律丢弃，防串单元
  const navSeqRef = useRef(0);
  const extractSeqRef = useRef(0);
  const renderSeqRef = useRef(0); // A止血：单单元PDF渲染绑定序号，切走即作废
  const savingRef = useRef(false);

  // R2 切图列表与本地渲染
  const [r2Pages, setR2Pages] = useState([]);
  const [loadingPages, setLoadingPages] = useState(false);
  const [renderedImages, setRenderedImages] = useState([]); // [{blob, url}]
  const [rendering, setRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState('');

  // AI 提取与保存状态
  const [extracting, setExtracting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [lastSavedTime, setLastSavedTime] = useState(null);
  const [activeTab, setActiveTab] = useState('vocab'); // 'vocab' | 'patterns' | 'phonics' | 'reading' | 'grammar'

  // 弹窗状态
  const [showBooksManage, setShowBooksManage] = useState(false);
  const [showAddWizard, setShowAddWizard] = useState(false);
  const [showBatchBookModal, setShowBatchBookModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showAiSettingsModal, setShowAiSettingsModal] = useState(false);
  const [aiStatus, setAiStatus] = useState(null); // 教材库独立配置状态 {configured, model, source}
  const [aiStatusError, setAiStatusError] = useState('');
  const [previewImageModal, setPreviewImageModal] = useState(null);

  // 预览大图上一张/下一张切换
  const tbModalHasPrev = Boolean(previewImageModal?.list && previewImageModal.index > 0);
  const tbModalHasNext = Boolean(previewImageModal?.list && previewImageModal.index < previewImageModal.list.length - 1);

  const handleTbModalPrev = (e) => {
    if (e) e.stopPropagation();
    if (previewImageModal?.list && previewImageModal.index > 0) {
      const newIdx = previewImageModal.index - 1;
      const item = previewImageModal.list[newIdx];
      setPreviewImageModal({ ...previewImageModal, url: item.url, title: item.title, index: newIdx });
    }
  };

  const handleTbModalNext = (e) => {
    if (e) e.stopPropagation();
    if (previewImageModal?.list && previewImageModal.index < previewImageModal.list.length - 1) {
      const newIdx = previewImageModal.index + 1;
      const item = previewImageModal.list[newIdx];
      setPreviewImageModal({ ...previewImageModal, url: item.url, title: item.title, index: newIdx });
    }
  };

  useEffect(() => {
    if (!previewImageModal) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setPreviewImageModal(null);
      else if (e.key === 'ArrowLeft') handleTbModalPrev();
      else if (e.key === 'ArrowRight') handleTbModalNext();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewImageModal]);
  const [selectedSeries, setSelectedSeries] = useState('ALL');
  // 手机单栏分段导航：教材 / 目录 / 内容（桌面三栏并排，此状态不影响）
  const [mobilePane, setMobilePane] = useState('content');
  // 统一管理界面四 Tab：书架与内容 / 新增教材向导 / 健康与授权 / AI 设置
  const [unifiedTab, setUnifiedTab] = useState('shelf');
  const [health, setHealth] = useState(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState('');
  const loadHealth = async () => {
    if (!canWrite || healthLoading) return;
    setHealthLoading(true); setHealthError('');
    try {
      const [dual, orphans, legacy, readiness] = await Promise.all([
        tb.dualReadCheck(), tb.orphans(), tb.legacyUsage(), tb.flagReadiness(),
      ]);
      setHealth({ dual: dual.data || dual, orphans: orphans.data || orphans,
        legacy: legacy.data || legacy, readiness: readiness.data || readiness });
    } catch (e) { setHealthError(e?.message || '健康数据加载失败'); }
    finally { setHealthLoading(false); }
  };

  // 提取所有教材系列 (Series)
  const seriesList = Array.from(new Set(books.map(b => b.series || '未分类系列'))).filter(Boolean);

  // 搜索（书名/code/系列）+ 系列筛选 + 分页后再分组展示
  const searchedBooks = filterByQuery(books, bookQuery, ['name', 'code', 'series']);
  const seriesBooks = selectedSeries === 'ALL' ? searchedBooks : searchedBooks.filter(b => (b.series || '未分类系列') === selectedSeries);
  const bookPaging = paginate(seriesBooks, bookPage, 12);
  // 系列分组折叠头已与筛选胶囊合并（册数在胶囊上），书卡平铺、卡上标系列

  // AI 设置：教材库独立配置（scope=textbooks，只管教材提取，与智能教研
  // 互不影响），前端不存本地副本；入口旁显示本处状态/模型，保存/清除
  // 后只刷新本处。
  const loadAiStatus = async () => {
    try {
      const data = await aiSettingsOps.get('textbooks');
      setAiStatus(data || null);
      setAiStatusError('');
    } catch (e) {
      setAiStatus(null);
      setAiStatusError(e?.message || '教材库 AI 配置状态加载失败');
    }
  };

  useEffect(() => {
    if (canWrite) loadAiStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAiSettingsChanged = (fresh) => {
    if (fresh) {
      setAiStatus(fresh);
      setAiStatusError('');
    } else {
      loadAiStatus();
    }
  };

  // 加载教材列表
  useEffect(() => {
    loadBooks();
  }, []);

  const loadBooks = async (keepSelection = true) => {
    setLoading(true);
    try {
      const resp = await tb.listBooks();
      const list = resp.data || [];
      setBooks(list);
      setBooksError('');
      if (list.length > 0 && (!selectedBookCode || !keepSelection)) {
        selectBook(list[0].code, { skipDirtyCheck: true });
      }
    } catch (e) {
      // 加载失败显式报错，不以空列表冒充无教材
      setBooksError('教材列表加载失败：' + (e?.message || '未知错误'));
    }
    setLoading(false);
  };

  // 未保存守卫：切书/切单元/关窗共用
  const confirmDiscardDirty = (actionLabel) => {
    if (!isDirty) return true;
    return confirm(`当前单元有未保存的修改，${actionLabel}将丢失未保存的内容。是否继续？`);
  };

  // 切换选中教材（查未保存 + 竞态序号）
  const selectBook = async (code, opts = {}) => {
    if (code === selectedBookCode && !opts.force) return;
    if (!opts.skipDirtyCheck && !confirmDiscardDirty('切换教材')) return;
    const seq = ++navSeqRef.current;
    extractSeqRef.current += 1;
    renderSeqRef.current += 1;
    setExtracting(false); // A止血：提取中切走不永久卡死
    setRendering(false);
    setRenderProgress('');
    setIsDirty(false);
    setLastSavedTime(null);
    setSelectedBookCode(code);
    setSelectedUnitNum(null);
    setUnitDetail(null);
    setDetailLoaded(false);
    setDetailError('');
    setPagesError('');
    setR2Pages([]);
    setRenderedImages([]);
    setUnitQuery('');
    setUnitPage(1);
    setLoadingUnits(true);
    try {
      const resp = await tb.unitsManage(code);
      if (seq !== navSeqRef.current) return; // 已切走，迟到响应丢弃
      const units = resp.data?.units || [];
      setBookUnits(units);
      setUnitsError('');
      setLoadingUnits(false);
      if (units.length > 0) {
        selectUnit(code, units[0].unit_number, { skipDirtyCheck: true, units });
      }
    } catch (e) {
      if (seq !== navSeqRef.current) return;
      setBookUnits([]);
      setUnitsError('单元目录加载失败：' + (e?.message || '未知错误'));
      setLoadingUnits(false);
    }
  };

  // 一键初始化单元大纲
  const handleInitUnits = async (code, structType = 'unit') => {
    if (!code) return;
    try {
      setLoadingUnits(true);
      await tb.initUnits(code, structType);
      await selectBook(code, { skipDirtyCheck: true, force: true });
    } catch (e) {
      showToast('初始化大纲失败: ' + e.message, 'error');
      setLoadingUnits(false);
    }
  };

  // 课时/单元大纲标题编辑与新增
  const [editingUnitNum, setEditingUnitNum] = useState(null);
  const [editingUnitTitle, setEditingUnitTitle] = useState('');

  const handleSaveUnitTitle = async (code, num, newTitle) => {
    if (!newTitle.trim()) return setEditingUnitNum(null);
    try {
      await tb.patchUnitTitle(code, num, newTitle.trim());
      setBookUnits(prev => prev.map(u => u.unit_number === num ? { ...u, unit_title: newTitle.trim() } : u));
      setEditingUnitNum(null);
    } catch (e) {
      showToast('修改失败: ' + e.message, 'error');
    }
  };

  const handleAddNewUnit = async (code) => {
    const nextNum = bookUnits.length > 0 ? Math.max(...bookUnits.map(u => u.unit_number)) + 1 : 1;
    const firstTitle = bookUnits[0]?.unit_title || '';
    const prefix = firstTitle.includes('Lesson') ? 'Lesson' : firstTitle.includes('Chapter') ? 'Chapter' : firstTitle.includes('Story') ? 'Story' : 'Unit';
    const defaultTitle = `${prefix} ${nextNum}`;
    const customTitle = prompt(`请输入第 ${nextNum} 课/单元的标题名称:`, defaultTitle);
    if (!customTitle) return;

    try {
      await tb.addUnit(code, nextNum, customTitle.trim());
      await selectBook(code, { skipDirtyCheck: true, force: true });
    } catch (e) {
      showToast('添加失败: ' + e.message, 'error');
    }
  };

  // 删除单个课时/单元
  const handleDeleteUnit = async (code, unitNum, unitTitle) => {
    const title = unitTitle || `Unit ${unitNum}`;
    if (!confirm(`确定要彻底删除【${title}】吗？\n该单元已录入的词汇与句型等内容也将一并清除。`)) {
      return;
    }

    try {
      await tb.deleteUnit(code, unitNum);
      if (selectedUnitNum === unitNum) {
        setSelectedUnitNum(null);
        setUnitDetail(null);
      }
      await selectBook(code, { skipDirtyCheck: true, force: true });
    } catch (e) {
      showToast('删除失败: ' + e.message, 'error');
    }
  };

  // 批量删除选中的课时/单元
  const handleBatchDeleteUnits = async (code, unitNumbers) => {
    if (!unitNumbers || unitNumbers.length === 0) return;
    if (!confirm(`确定要彻底删除选中的 ${unitNumbers.length} 个课时/单元吗？\n已录入的词汇与句型等内容也将一并清除。`)) {
      return;
    }

    try {
      await tb.batchDeleteUnits(code, { unit_numbers: unitNumbers });
      if (unitNumbers.includes(selectedUnitNum)) {
        setSelectedUnitNum(null);
        setUnitDetail(null);
      }
      await selectBook(code, { skipDirtyCheck: true, force: true });
      setShowDeleteModal(false);
    } catch (e) {
      showToast('批量删除失败: ' + e.message, 'error');
    }
  };

  // 清空整本教材目录
  const handleClearAllUnits = async (code) => {
    if (!confirm(`⚠️ 高风险操作！\n确定要清空教材【${code}】的所有课时与已录入内容吗？此操作不可逆！`)) {
      return;
    }

    try {
      await tb.batchDeleteUnits(code, { clear_all: true });
      setSelectedUnitNum(null);
      setUnitDetail(null);
      await selectBook(code, { skipDirtyCheck: true, force: true });
      setShowDeleteModal(false);
    } catch (e) {
      showToast('清空失败: ' + e.message, 'error');
    }
  };

  // 切换选中单元（查未保存 + 竞态序号 + 加载失败显式）
  const selectUnit = async (code, unitNum, opts = {}) => {
    if (!opts.skipDirtyCheck && unitNum !== selectedUnitNum && !confirmDiscardDirty('切换单元')) return;
    const seq = ++navSeqRef.current;
    extractSeqRef.current += 1;
    renderSeqRef.current += 1;
    setExtracting(false); // A止血：提取中切走不永久卡死
    setRendering(false);
    setRenderProgress('');
    setIsDirty(false);
    setLastSavedTime(null);
    setSelectedUnitNum(unitNum);
    setLoadingDetail(true);
    setDetailLoaded(false);
    setDetailError('');
    setPagesError('');
    setRenderedImages([]);
    const units = opts.units || bookUnits;
    const u = units.find(item => item.unit_number === unitNum);
    setUnitDetail({
      unit_number: unitNum,
      unit_title: u?.unit_title || `Unit ${unitNum}`,
      vocab: [],
      patterns: [],
      grammar: [],
      extra_content: {}
    });
    try {
      const resp = await tb.getContent(code, unitNum);
      if (seq !== navSeqRef.current) return;
      if (resp.data) {
        setUnitDetail({
          unit_number: unitNum,
          unit_title: resp.data.unit_title || u?.unit_title || `Unit ${unitNum}`,
          ...normalizeContentLists(resp.data),
          extra_content: resp.data.extra_content || {}
        });
      }
      setDetailLoaded(true);
    } catch (e) {
      if (seq !== navSeqRef.current) return;
      // 失败显式呈现并锁保存/提取，防拿空占位覆盖云端
      setDetailError('单元内容加载失败：' + (e?.message || '未知错误') + '（已锁定保存，避免覆盖云端数据）');
    }
    loadUnitPages(code, unitNum, seq);
    if (seq === navSeqRef.current) setLoadingDetail(false);
  };

  const loadUnitPages = async (code, unitNum, seq = navSeqRef.current) => {
    setLoadingPages(true);
    try {
      const resp = await tb.unitPages(code, unitNum);
      if (seq !== navSeqRef.current) return;
      setR2Pages(resp.data?.pages || []);
      setPagesError('');
    } catch (e) {
      if (seq !== navSeqRef.current) return;
      setR2Pages([]);
      setPagesError('切图列表加载失败：' + (e?.message || '未知错误'));
    }
    if (seq === navSeqRef.current) setLoadingPages(false);
  };

  // 处理单单元 PDF 上传与浏览器端切片
  const handlePdfUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // A止血：渲染绑定当前书/单元序号，切走后旧切片一律丢弃防串单元入库
    const seq = ++renderSeqRef.current;
    const navSeq = navSeqRef.current;
    const stale = () => seq !== renderSeqRef.current || navSeq !== navSeqRef.current;
    setRendering(true);
    setRenderProgress('正在加载 PDF 解析引擎...');
    try {
      const pdfjsLib = await import('pdfjs-dist');
      const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      const numPages = pdf.numPages;
      const imgs = [];

      for (let i = 1; i <= numPages; i++) {
        if (stale()) return;
        setRenderProgress(`正在渲染第 ${i} / ${numPages} 页...`);
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;

        const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.9));
        if (!blob) throw new Error(`第 ${i} 页渲染失败`);
        imgs.push({ blob, url: URL.createObjectURL(blob) });
      }

      if (stale()) return;
      setRenderedImages(imgs);
    } catch (err) {
      if (stale()) return;
      if (err.message && (err.message.includes('dynamically imported module') || err.message.includes('MIME type'))) {
        if (confirm('系统已发布更新版本，需要刷新浏览器以载入最新组件。是否立即刷新？')) {
          window.location.reload();
          return;
        }
      }
      showToast('PDF 解析失败: ' + err.message, 'error');
    }
    if (!stale()) { setRendering(false); setRenderProgress(''); }
  };

  // 扩展维度编辑辅助函数
  const updateExtraField = (dim, idx, field, val) => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => {
      if (!prev) return prev;
      const extra = { ...(prev.extra_content || {}) };
      const arr = [...(extra[dim] || [])];
      arr[idx] = { ...arr[idx], [field]: val };
      extra[dim] = arr;
      return { ...prev, extra_content: extra };
    });
  };

  const removeExtraItem = (dim, idx) => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => {
      if (!prev) return prev;
      const extra = { ...(prev.extra_content || {}) };
      const arr = [...(extra[dim] || [])];
      arr.splice(idx, 1);
      extra[dim] = arr;
      return { ...prev, extra_content: extra };
    });
  };

  const addExtraItem = (dim, defaultItem) => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => {
      if (!prev) return prev;
      const extra = { ...(prev.extra_content || {}) };
      const arr = [...(extra[dim] || [])];
      arr.push(defaultItem);
      extra[dim] = arr;
      return { ...prev, extra_content: extra };
    });
  };

  // 🤖 单 Unit AI 提取：保留旧数据、成功标 dirty、空/失败不覆盖、竞态序号防串单元
  const handleAiExtract = async () => {
    if (!canWrite || !selectedBookCode || selectedUnitNum === null || !detailLoaded) return;
    if (renderedImages.length === 0 && r2Pages.length === 0) {
      showToast('请先上传课本 PDF 切片或等待切图载入', 'error');
      return;
    }
    const code = selectedBookCode;
    const unitNum = selectedUnitNum;
    const seq = ++extractSeqRef.current;
    const navSeq = navSeqRef.current;
    setExtracting(true);
    // 不清空旧数据：提取失败/空结果时原内容原样保留
    try {
      const fd = new FormData();
      if (renderedImages.length > 0) {
        renderedImages.forEach((img, i) => {
          const pNum = img.pageNum || (i + 1);
          fd.append('images', img.blob, `page-${String(pNum).padStart(2, '0')}.jpg`);
        });
      }
      const curBook = books.find(b => b.code === code);
      if (curBook?.content_schema) fd.append('content_schema', JSON.stringify(curBook.content_schema));
      const json = await tb.previewUnit(code, unitNum, fd);
      if (seq !== extractSeqRef.current || navSeq !== navSeqRef.current) return; // 已切走，丢弃
      const d = json.data;
      if (!d || isEmptyContent(d)) {
        showToast('AI 未提取到知识点，已保留原有内容，未做覆盖', 'error');
        return;
      }
      const u = bookUnits.find(item => item.unit_number === unitNum);
      setUnitDetail({
        unit_number: unitNum,
        unit_title: d.unit_title || u?.unit_title || `Unit ${unitNum}`,
        ...normalizeContentLists(d),
        extra_content: d.extra_content || {}
      });
      setIsDirty(true); // 提取结果未入库，明确标未保存
      loadUnitPages(code, unitNum);
      const c = contentCounts(d);
      showToast(`🎉 AI 识别成功！已识别 ${c.vocab} 个核心词汇、${c.patterns} 个句型` + (c.extra > 0 ? `及 ${c.extra} 项拓展要素` : '') + '，请校对后点击【保存入库】！', 'success');
    } catch (err) {
      if (seq === extractSeqRef.current && navSeq === navSeqRef.current) {
        showToast('AI 识别失败，已保留原有内容：' + err.message, 'error');
      }
    } finally {
      if (seq === extractSeqRef.current) setExtracting(false);
    }
  };

  // 保存当前校对内容：防重复提交、标题保存失败显式、竞态序号
  const handleSaveUnitContent = async () => {
    if (!canWrite || !selectedBookCode || selectedUnitNum === null || !unitDetail || !detailLoaded) return;
    if (savingRef.current) return; // Ctrl+S 与按钮共用防重入
    const code = selectedBookCode;
    const unitNum = selectedUnitNum;
    const navSeq = navSeqRef.current;
    savingRef.current = true;
    setSaving(true);
    try {
      const validVocab = (unitDetail.vocab || []).filter(v => (v.word || '').trim().length > 0);
      const validPatterns = (unitDetail.patterns || []).filter(p => (p.pattern || '').trim().length > 0);
      const validGrammar = (unitDetail.grammar || []).filter(g => (g.point || '').trim().length > 0);
      // 空内容覆盖需确认，防误清已录入知识点
      const hadContent = !isEmptyContent(unitDetail) || (bookUnits.find(u => u.unit_number === unitNum)?.has_content);
      if (validVocab.length + validPatterns.length + validGrammar.length === 0 && isEmptyContent({ extra_content: unitDetail.extra_content }) && hadContent) {
        if (!confirm('当前内容为空，保存将清空该单元已录入的词汇/句型/语法。确定继续？')) return;
      }
      const resp = await tb.saveContent(code, unitNum, {
        vocab: validVocab,
        patterns: validPatterns,
        grammar: validGrammar,
        extra_content: unitDetail.extra_content || {},
        extracted_by: 'ai_workbench'
      });
      if (!resp.data) throw new Error(resp.error?.message || '保存响应无数据，无法确认已入库');
      let titleError = '';
      if (unitDetail.unit_title) {
        try { await tb.patchUnitTitle(code, unitNum, unitDetail.unit_title); }
        catch (te) { titleError = te?.message || '未知错误'; }
      }
      if (navSeq !== navSeqRef.current) return;
      if (titleError) {
        // 内容已存、标题未存：不报全成功，保留 dirty 供重试
        showToast('内容已保存，但单元标题保存失败：' + titleError, 'error');
        setIsDirty(true);
      } else {
        setIsDirty(false);
        setLastSavedTime(new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }));
        showToast('✅ 保存成功！词汇与教学内容已同步更新至云端数据库', 'success');
      }
      setUnitDetail(prev => (prev && prev.unit_number === unitNum
        ? { ...prev, vocab: validVocab, patterns: validPatterns, grammar: validGrammar } : prev));
      const uResp = await tb.unitsManage(code);
      if (navSeq === navSeqRef.current) setBookUnits(uResp.data?.units || []);
    } catch (err) {
      if (navSeq === navSeqRef.current) showToast('保存出错: ' + err.message, 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // 快捷键 Ctrl+S / Cmd+S 保存当前单元修改
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveUnitContent();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedBookCode, selectedUnitNum, unitDetail, isDirty]);

  // A止血 dirty出口统一：关窗/刷新时未保存拦截
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // 删除单张切图：只走受限路径 code/单元/页码，不传任意 R2 key（旧死按钮修复）
  const handleDeletePageImg = async (pageObj) => {
    if (!canWrite) return;
    const pageNum = Number(pageObj?.page_num ?? pageObj);
    if (!Number.isInteger(pageNum) || pageNum < 1) {
      showToast('切图页码不合法，无法删除', 'error');
      return;
    }
    if (!confirm(`确定删除第 ${pageNum} 页切图吗？`)) return;
    const code = selectedBookCode;
    const unitNum = selectedUnitNum;
    try {
      await tb.deletePageImg(code, unitNum, pageNum);
      const resp = await tb.unitPages(code, unitNum);
      const pages = resp.data?.pages || [];
      setR2Pages(pages);
      if (pages.some(pg => Number(pg.page_num) === pageNum)) {
        showToast(`第 ${pageNum} 页切图删除后仍在列表中，未确认删除成功`, 'error');
      } else {
        showToast(`✅ 已删除第 ${pageNum} 页切图`, 'success');
      }
    } catch (e) {
      showToast('删除失败: ' + e.message, 'error');
    }
  };

  // 一键清空当前单元所有 R2 切图（删后复核列表）
  const handleClearAllPages = async () => {
    if (!canWrite) return;
    if (!confirm(`⚠️ 确定清空该单元 (${selectedBookCode} Unit ${selectedUnitNum}) 在 R2 中的全部 ${r2Pages.length} 张切图吗？`)) return;
    const code = selectedBookCode;
    const unitNum = selectedUnitNum;
    try {
      await tb.clearUnitPages(code, unitNum);
      const resp = await tb.unitPages(code, unitNum);
      const pages = resp.data?.pages || [];
      setR2Pages(pages);
      if (pages.length > 0) showToast(`清空后仍有 ${pages.length} 张切图，未确认清空成功`, 'error');
      else showToast('✅ 已成功清空该单元所有切图', 'success');
    } catch (e) {
      showToast('清空失败: ' + e.message, 'error');
    }
  };

  // 编辑助手函数
  const addVocabItem = () => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => ({
      ...prev,
      vocab: [...(prev.vocab || []), { word: '', translation: '', is_core: true, difficulty: 1 }]
    }));
  };

  const updateVocabItem = (index, field, val) => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => {
      const list = [...prev.vocab];
      list[index] = { ...list[index], [field]: val };
      return { ...prev, vocab: list };
    });
  };

  const removeVocabItem = (index) => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => ({
      ...prev,
      vocab: prev.vocab.filter((_, i) => i !== index)
    }));
  };

  const addPatternItem = () => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => ({
      ...prev,
      patterns: [...(prev.patterns || []), { pattern: '', translation: '', is_core: true }]
    }));
  };

  const updatePatternItem = (index, field, val) => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => {
      const list = [...prev.patterns];
      list[index] = { ...list[index], [field]: val };
      return { ...prev, patterns: list };
    });
  };

  const removePatternItem = (index) => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => ({
      ...prev,
      patterns: prev.patterns.filter((_, i) => i !== index)
    }));
  };

  const addGrammarItem = () => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => ({
      ...prev,
      grammar: [...(prev.grammar || []), { point: '', example: '', is_core: true, page: '' }]
    }));
  };

  const updateGrammarItem = (index, field, val) => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => {
      const list = [...prev.grammar];
      list[index] = { ...list[index], [field]: val };
      return { ...prev, grammar: list };
    });
  };

  const removeGrammarItem = (index) => {
    if (!canWrite || !detailLoaded) return;
    setIsDirty(true);
    setUnitDetail(prev => ({
      ...prev,
      grammar: prev.grammar.filter((_, i) => i !== index)
    }));
  };

  const selectedBook = books.find(b => b.code === selectedBookCode);
  const searchedUnits = filterByQuery(bookUnits, unitQuery, ['unit_title', 'unit_number']);
  const unitPaging = paginate(searchedUnits, unitPage, 20);
  const schemaType = selectedBook?.content_schema?.type || (selectedBookCode?.toLowerCase().includes('phonics') ? 'phonics' : 'general_english');

  const kpiUnits = books.reduce((n, b) => n + (Number(b.total_units) || 0), 0);
  const kpiRecorded = books.reduce((n, b) => n + (Number(b.unit_count) || 0), 0);
  const kpiKp = health?.readiness?.counts?.kp_active;
  const kpiOrphan = health?.orphans?.total ?? health?.orphans?.summary?.total ?? health?.dual?.orphan_assets;
  const aiSourceLabel = aiStatus?.source === 'database'
    ? ' · 服务端保存'
    : aiStatus?.source === 'environment' ? ' · 环境变量' : '';
  const aiStatusText = aiStatusError
    ? '教材库 AI 状态加载失败'
    : !aiStatus
      ? '教材库 AI 状态加载中…'
      : aiStatus.configured
        ? `教材库 AI：${aiStatus.model || '已配置'}${aiSourceLabel}`
        : '教材库 AI 未配置';

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[500px] text-gray-500 gap-2">
        <Loader className="w-5 h-5 animate-spin text-primary-500" />
        <span>正在加载教材库…</span>
      </div>
    );
  }

  return (
    <div className={`min-h-[calc(100dvh-64px)] md:min-h-[100dvh] lg:h-[100dvh] flex flex-col bg-[#eef2f7] font-sans px-3 sm:px-4 xl:px-[22px] pt-4 ${canWrite && selectedUnitNum !== null && unitDetail ? 'pb-24 lg:pb-4' : 'pb-4'} ${readOnly ? 'tb-readonly' : ''}`}>
      {/* 页头：标题只留「教材库」，AI 状态收成胶囊 */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2.5 shrink-0 mb-3.5">
        <h1 className="text-[22px] font-extrabold tracking-[0.2px] text-gray-900">教材库</h1>
        {canWrite && (
          <span className="inline-flex items-center gap-1.5 max-w-full whitespace-nowrap overflow-hidden text-ellipsis rounded-full border border-[#e2e8f2] bg-white px-3 py-1.5 text-xs text-gray-500" title={aiStatusError || aiStatusText}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${aiStatus?.configured && !aiStatusError ? 'bg-success-600' : 'bg-amber-500'}`} />
            <span className="truncate">{aiStatusText}</span>
          </span>
        )}
        <div className="flex-1" />
        {canWrite && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowAiSettingsModal(true)} className="min-h-10 whitespace-nowrap rounded-[11px] border-[#e2e8f2] bg-white font-semibold text-gray-700 hover:bg-gray-50">
            <Sparkles className="w-4 h-4 mr-1.5" /> 教材库 AI 设置
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowBatchBookModal(true)} className="min-h-10 whitespace-nowrap rounded-[11px] border-primary-200 bg-white font-semibold text-primary-700 hover:bg-primary-50">
            <Book className="w-4 h-4 mr-1.5" /> 整本 PDF 批量导入
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowBooksManage(true)} className="min-h-10 whitespace-nowrap rounded-[11px] border-[#e2e8f2] bg-white font-semibold text-gray-700 hover:bg-gray-50">
            <Layers className="w-4 h-4 mr-1.5" /> 管理教材
          </Button>
          <Button variant="primary" size="sm" onClick={() => setShowAddWizard(true)} className="min-h-10 whitespace-nowrap rounded-[11px] bg-brand-gradient text-white shadow-[0_4px_14px_rgba(29,111,184,0.28)] font-bold hover:opacity-95">
            <Plus className="w-4 h-4 mr-1.5" /> 新增教材
          </Button>
        </div>
        )}
        {readOnly && <span className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">机构账号只读：可查看教材与知识点，写操作与 AI 设置仅管理员可用</span>}
      </div>
      <LoadErrorBanner message={booksError} onRetry={() => loadBooks(false)} className="mb-3 shrink-0" />
      {/* 统一界面四 Tab（Roger 定版全保留；org 只读仅书架与健康口径） */}
      <div className="mb-3 flex shrink-0 gap-1 overflow-x-auto rounded-xl bg-white p-1 shadow-[0_1px_3px_rgba(22,35,58,0.05)]" role="tablist" aria-label="教材库统一管理">
        {[['shelf','书架与内容'],['wizard','新增教材向导'],['health','健康与授权'],['ai','AI 设置']].map(([key,label]) => (
          <button key={key} type="button" role="tab" aria-selected={unifiedTab===key}
            onClick={() => { setUnifiedTab(key); if (key==='wizard' && canWrite) setShowAddWizard(true); if (key==='ai' && canWrite) setShowAiSettingsModal(true); if (key==='health') loadHealth(); }}
            className={`min-h-10 shrink-0 whitespace-nowrap rounded-[9px] px-3.5 text-sm font-semibold ${unifiedTab===key ? 'bg-brand-gradient text-white shadow-sm' : 'text-gray-600 hover:bg-[#f4f8fd]'}`}>{label}</button>
        ))}
      </div>
      {/* KPI 带 5 个（真数：教材/单元/已录入来自书单，kp/orphan 来自健康端点，未加载明示） */}
      <div className="mb-3 grid shrink-0 grid-cols-3 gap-2.5 lg:grid-cols-5">
        {[[books.length,'教材（全部）'],[kpiUnits,'单元 / 节'],[kpiRecorded,'已录入单元'],[kpiKp ?? '—','知识点 kp'],[kpiOrphan ?? '—','orphan']].map(([v,label],i) => (
          <div key={label} className={`rounded-2xl border border-[#e2e8f2] bg-white px-3.5 py-2.5 shadow-[0_1px_3px_rgba(22,35,58,0.05)] ${i>2 ? 'hidden lg:block' : ''}`}>
            <div className="text-xl font-extrabold text-gray-900">{typeof v==='number' ? v.toLocaleString() : v}</div>
            <div className="text-xs text-gray-500">{label}{(i>2 && v==='—') ? ' · 健康页加载' : ''}</div>
          </div>
        ))}
      </div>
      {unifiedTab==='health' && (
        <section className="mb-3 shrink-0 rounded-2xl border border-[#e2e8f2] bg-white p-4 shadow-[0_1px_3px_rgba(22,35,58,0.05)]" aria-label="健康与授权">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-gray-900">健康与授权</h2>
            {['教师全库通用','在读可见','退课回收','WB 不互通','org 只读不下 PDF','无日期 90 天'].map(t => <span key={t} className="whitespace-nowrap rounded-full bg-[#f4f8fd] px-2.5 py-1 text-[11.5px] font-semibold text-gray-600">{t}</span>)}
            <span className="flex-1" />
            {canWrite && <Button variant="outline" size="sm" onClick={loadHealth} disabled={healthLoading} className="min-h-10 whitespace-nowrap rounded-[11px]">{healthLoading ? '加载中…' : '刷新健康数据'}</Button>}
          </div>
          {readOnly && <p className="mt-2 text-xs text-gray-500">机构账号只读：健康明细仅管理员可加载。</p>}
          {healthError && <p className="mt-2 text-xs font-semibold text-danger-600">{healthError}</p>}
          {health && <div className="mt-3 grid gap-2 text-xs text-gray-600 sm:grid-cols-2 lg:grid-cols-4">
            <div>双读校验 diff：<b>{health.dual?.diff_items ?? '—'}</b> · ready：<b>{String(health.dual?.ready_for_cutover ?? '—')}</b></div>
            <div>orphan：<b>{kpiOrphan ?? '—'}</b> · kp 警告：<b>{health.dual?.kp_warnings ?? '—'}</b></div>
            <div>知识点 kp：<b>{kpiKp ?? '—'}</b> · class_kp：<b>{health.readiness?.counts?.class_kp ?? '—'}</b></div>
            <div>legacy 观察：<b>{health.legacy?.days ?? 30} 天</b> · 下一步：{health.readiness?.next_step || '—'}</div>
          </div>}
          {!health && canWrite && !healthLoading && <p className="mt-2 text-xs text-gray-500">点「刷新健康数据」加载双读 / orphan / legacy-usage（只读）。知识点待补抽以健康数据为准，不编数。</p>}
        </section>
      )}

      {/* 手机分段导航（桌面隐藏，三栏并排） */}
      <div className="lg:hidden flex shrink-0 rounded-xl bg-[#e3ebf6] p-1 mb-3" role="tablist" aria-label="教材库分段导航">
        {[['books', '教材'], ['units', '目录'], ['content', '内容']].map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={mobilePane === key}
            onClick={() => setMobilePane(key)}
            className={`flex-1 min-h-10 rounded-[9px] text-sm font-semibold transition-colors ${mobilePane === key ? 'bg-white text-primary-700 shadow-[0_1px_4px_rgba(22,35,58,0.12)]' : 'text-gray-500'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 三栏工作区主体：教材/目录收窄，工作区优先 */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3.5">
        
        {/* ================= 第一栏：教材（收窄，系列筛选胶囊含册数） ================= */}
        <div className={`w-full lg:w-[224px] xl:w-[254px] shrink-0 min-h-0 flex-col rounded-2xl border border-[#e2e8f2] bg-white shadow-[0_1px_3px_rgba(22,35,58,0.05)] ${mobilePane === 'books' ? 'flex' : 'hidden'} lg:flex`}>
          <div className="flex items-center justify-between gap-2 px-3.5 pt-3.5 pb-1">
            <h2 className="flex items-baseline gap-1.5 text-sm font-bold text-gray-900">
              教材系列 <span className="text-xs font-semibold text-gray-400">{books.length} 册</span>
            </h2>
            {canWrite && (
            <button type="button" className="inline-flex min-h-10 items-center whitespace-nowrap rounded-[11px] px-2 text-[13px] font-semibold text-primary-600 hover:bg-primary-50" onClick={() => setShowAddWizard(true)}>
              <Plus className="w-3.5 h-3.5 mr-0.5" /> 新增教材
            </button>
            )}
          </div>

          <div className="px-3.5 pt-1 shrink-0">
            <input type="search" value={bookQuery} onChange={(e) => { setBookQuery(e.target.value); setBookPage(1); }}
              placeholder="搜索教材名 / 代码 / 系列" aria-label="搜索教材"
              className="min-h-10 w-full rounded-[10px] border border-[#e2e8f2] bg-[#f4f8fd] px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500" />
          </div>
          {/* 系列筛选胶囊（与原分组折叠头合并，册数保留） */}
          {seriesList.length > 1 && (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-3.5 pt-2.5 pb-1">
              <button
                type="button"
                onClick={() => { setSelectedSeries('ALL'); setBookPage(1); }}
                className={`inline-flex min-h-10 items-center whitespace-nowrap rounded-full px-3 text-xs transition-colors ${
                  selectedSeries === 'ALL'
                    ? 'bg-primary-600 font-bold text-white'
                    : 'border border-[#e2e8f2] bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                全部 ({books.length})
              </button>
              {seriesList.map(s => (
                <button
                  type="button"
                  key={s}
                  onClick={() => { setSelectedSeries(s); setBookPage(1); }}
                  className={`inline-flex min-h-10 items-center whitespace-nowrap rounded-full px-3 text-xs transition-colors ${
                    selectedSeries === s
                      ? 'bg-primary-600 font-bold text-white'
                      : 'border border-[#e2e8f2] bg-white text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                  }`}
                >
                  {s} ({books.filter(b => (b.series || '未分类系列') === s).length})
                </button>
              ))}
            </div>
          )}

          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3.5">
            {bookPaging.rows.map(b => {
              const isSelected = b.code === selectedBookCode;
              return (
                <div
                  key={b.code}
                  onClick={() => { selectBook(b.code); setMobilePane('units'); }}
                  className={`cursor-pointer rounded-[13px] border-[1.5px] p-3 text-left transition-all ${
                    isSelected
                      ? 'border-primary-600 bg-[#f2f8ff] shadow-[0_0_0_3px_rgba(29,111,184,0.10)]'
                      : 'border-[#e2e8f2] bg-white hover:border-primary-300 hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[14.5px] font-bold leading-tight text-gray-900">{b.name}</span>
                    <span className="h-fit shrink-0 whitespace-nowrap rounded-md bg-[#eef2f7] px-1.5 py-0.5 text-[11px] font-bold uppercase text-gray-500">{b.level || '未设等级'}</span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-gray-500">
                    <span className="min-w-0 truncate" title={`${b.code} · ${b.series || '未分类系列'}`}>{b.code}</span>
                    <span className="shrink-0 whitespace-nowrap"><b className="text-primary-600">{b.unit_count || 0} / {b.total_units}</b> 单元已录入</span>
                  </div>
                  {/* 进度条 */}
                  <div className="mt-2.5 h-[5px] w-full overflow-hidden rounded-full bg-[#e6edf6]">
                    <div
                      className="h-full rounded-full bg-primary-500 transition-all duration-500 ease-out"
                      style={{ width: `${Math.min(100, Math.round(((b.unit_count || 0) / (b.total_units || 1)) * 100))}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {bookPaging.total === 0 && !booksError && (
              <div className="py-8 text-center text-xs text-gray-400">{bookQuery ? '没有匹配的教材' : '暂无教材'}</div>
            )}
          </div>
          <div className="shrink-0 border-t border-[#eef2f7] px-2.5">
            <PaginationBar page={bookPaging.page} totalPages={bookPaging.totalPages} total={bookPaging.total} unitLabel="册" onPage={setBookPage} />
          </div>
        </div>


        {/* ================= 第二栏：目录（收窄） ================= */}
        <div className={`w-full lg:w-[228px] xl:w-[258px] shrink-0 min-h-0 flex-col rounded-2xl border border-[#e2e8f2] bg-white shadow-[0_1px_3px_rgba(22,35,58,0.05)] ${mobilePane === 'units' ? 'flex' : 'hidden'} lg:flex`}>
          <div className="flex items-center justify-between gap-2 px-3.5 pt-3.5 pb-1">
            <h2 className="min-w-0 truncate text-sm font-bold text-gray-900">
              {selectedBook ? `${selectedBook.code} 目录` : '大纲目录'}
            </h2>
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="whitespace-nowrap rounded-full bg-[#f4f8fd] px-2.5 py-1 text-[11.5px] font-semibold text-gray-500">
                {bookUnits.length} 项
              </span>
              {canWrite && selectedBookCode && (
                <>
                  <button
                    type="button"
                    onClick={() => handleAddNewUnit(selectedBookCode)}
                    className="flex h-10 w-10 items-center justify-center rounded-[11px] border border-[#e2e8f2] bg-white text-gray-500 transition-colors hover:bg-primary-50 hover:text-primary-600"
                    title="新增单元"
                    aria-label="新增单元"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowDeleteModal(true)}
                    className="flex h-10 w-10 items-center justify-center rounded-[11px] border border-[#e2e8f2] bg-white text-danger-600 transition-colors hover:bg-danger-50"
                    title="删除单元"
                    aria-label="删除单元"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="shrink-0 space-y-2 px-3.5 pt-1">
            <input type="search" value={unitQuery} onChange={(e) => { setUnitQuery(e.target.value); setUnitPage(1); }}
              placeholder="搜索单元标题 / 编号" aria-label="搜索单元"
              className="min-h-10 w-full rounded-[10px] border border-[#e2e8f2] bg-[#f4f8fd] px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500" />
            <LoadErrorBanner message={unitsError} onRetry={() => selectedBookCode && selectBook(selectedBookCode, { skipDirtyCheck: true, force: true })} />
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3.5">
            {loadingUnits ? (
              <div className="flex items-center justify-center gap-2 py-8 text-center text-xs text-gray-400">
                <Loader className="w-3.5 h-3.5 animate-spin" /> 加载中...
              </div>
            ) : bookUnits.length === 0 ? (
              <div className="space-y-3 rounded-xl border border-dashed border-[#e2e8f2] bg-[#f4f8fd]/60 px-4 py-8 text-center">
                <BookOpen className="mx-auto h-8 w-8 text-gray-300 opacity-40" />
                <div className="text-xs font-medium text-gray-500">{unitsError ? '目录加载失败（见上方报错）' : '该教材暂未生成目录'}</div>
                {canWrite && selectedBookCode && !unitsError && (
                  <div className="space-y-2 pt-1">
                    <Button
                      size="sm"
                      variant="primary"
                      className="min-h-10 w-full rounded-[11px] bg-brand-gradient text-xs font-bold shadow-sm"
                      onClick={() => handleInitUnits(selectedBookCode, 'lesson')}
                    >
                      <Plus className="w-3.5 h-3.5 mr-1" /> 按 Lesson 生成 (如拼读)
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-10 w-full rounded-[11px] bg-white text-xs shadow-sm"
                      onClick={() => handleInitUnits(selectedBookCode, 'unit')}
                    >
                      <Plus className="w-3.5 h-3.5 mr-1" /> 按 Unit 生成 (综合课本)
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              unitPaging.rows.map(u => {
                const isSelected = u.unit_number === selectedUnitNum;
                const hasContent = u.has_content || u.content_count > 0;
                const title = u.unit_title || `Unit ${u.unit_number}`;
                const bookStruct = selectedBook?.content_schema?.structure_type || selectedBook?.structure_type;
                const isLesson = bookStruct === 'lesson' || (!bookStruct && title.toLowerCase().includes('lesson'));
                const isChapter = bookStruct === 'chapter' || (!bookStruct && title.toLowerCase().includes('chapter'));
                const isStory = bookStruct === 'story' || (!bookStruct && title.toLowerCase().includes('story'));
                const badgeText = isLesson ? `L${u.unit_number}` : isChapter ? `Ch${u.unit_number}` : isStory ? `St${u.unit_number}` : `U${u.unit_number}`;

                return (
                  <div
                    key={u.unit_number}
                    onClick={() => { selectUnit(selectedBookCode, u.unit_number); setMobilePane('content'); }}
                    className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-1.5 rounded-[11px] border px-2.5 py-0.5 transition-all ${
                      isSelected
                        ? 'border-transparent bg-brand-gradient font-bold text-white shadow-[0_4px_12px_rgba(29,111,184,0.25)]'
                        : 'border-transparent bg-white text-gray-700 hover:bg-[#f4f8fd]'
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className={`shrink-0 whitespace-nowrap rounded-md px-1.5 py-[3px] text-[11px] font-extrabold ${
                        isSelected ? 'bg-white/[0.22] text-white' : 'bg-[#eef2f7] text-gray-500'
                      }`}>
                        {badgeText}
                      </span>

                      {editingUnitNum === u.unit_number ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleSaveUnitTitle(selectedBookCode, u.unit_number, editingUnitTitle);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="flex min-w-0 flex-1 items-center gap-1"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={editingUnitTitle}
                            onChange={(e) => setEditingUnitTitle(e.target.value)}
                            onBlur={() => handleSaveUnitTitle(selectedBookCode, u.unit_number, editingUnitTitle)}
                            className="min-h-10 w-full rounded-lg border border-primary-400 bg-white px-2 py-1 text-sm text-gray-900 focus:outline-none"
                          />
                        </form>
                      ) : (
                        <div className="group/title flex min-w-0 flex-1 items-center">
                          <span className={`truncate text-sm ${isSelected ? 'text-white' : 'text-gray-900'}`} title={title}>
                            {title}
                          </span>
                          {canWrite && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingUnitNum(u.unit_number);
                              setEditingUnitTitle(title);
                            }}
                            className={`flex h-10 w-8 shrink-0 items-center justify-center rounded-[9px] opacity-60 transition-opacity lg:opacity-0 lg:group-hover/title:opacity-60 focus-visible:opacity-100 ${
                              isSelected ? 'text-white hover:bg-white/20' : 'text-gray-400 hover:bg-gray-200 hover:text-gray-700'
                            }`}
                            title="重命名"
                            aria-label={`重命名 ${title}`}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center">
                      {hasContent ? (
                        <span className={`flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-[3px] text-[11px] font-semibold ${
                          isSelected ? 'border-white/40 bg-white/[0.16] text-white' : 'border-success-200 bg-[#effaf4] text-success-700'
                        }`}>
                          <CheckCircle className="w-3 h-3" /> 已录入
                        </span>
                      ) : (
                        <span className={`whitespace-nowrap rounded-full border px-2 py-[3px] text-[11px] font-semibold ${
                          isSelected ? 'border-white/40 bg-white/[0.16] text-white' : 'border-[#e2e8f2] bg-white text-gray-400'
                        }`}>
                          待录入
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            {!loadingUnits && bookUnits.length > 0 && unitPaging.total === 0 && (
              <div className="py-8 text-center text-xs text-gray-400">没有匹配的单元</div>
            )}
          </div>
          <div className="shrink-0 border-t border-[#eef2f7] px-2.5">
            <PaginationBar page={unitPaging.page} totalPages={unitPaging.totalPages} total={unitPaging.total} unitLabel="个单元" onPage={setUnitPage} />
          </div>
        </div>


        {/* ================= 第三栏：工作区（优先，切片横条 + 知识点一屏） ================= */}
        <div className={`min-w-0 flex-1 min-h-0 flex-col ${mobilePane === 'content' ? 'flex' : 'hidden'} lg:flex`}>
          {selectedUnitNum === null || !unitDetail ? (
            <div className="flex flex-1 flex-col items-center justify-center space-y-3 rounded-2xl border border-[#e2e8f2] bg-white py-16 text-gray-400 shadow-[0_1px_3px_rgba(22,35,58,0.05)]">
              <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[#eef2f7] bg-[#f4f8fd]">
                <FileText className="w-8 h-8 text-gray-300" />
              </div>
              <p className="px-4 text-center text-sm font-medium">{readOnly ? '请选择教材单元查看' : '请选择需要编辑与提取的教材单元'}</p>
            </div>
          ) : (
            <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[#e2e8f2] bg-white shadow-[0_1px_3px_rgba(22,35,58,0.05)]">
              {/* 工作区 Header */}
              <div className="flex shrink-0 flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-[#e2e8f2] px-4 py-3 sm:px-[18px]">
                <span className="whitespace-nowrap rounded-lg bg-[#f4f8fd] px-2.5 py-1.5 text-[12.5px] font-semibold text-gray-500">
                  {selectedBookCode} · Unit {selectedUnitNum}
                </span>
                <input
                  type="text"
                  value={unitDetail.unit_title || ''}
                  onChange={(e) => {
                    setIsDirty(true);
                    setUnitDetail(prev => ({ ...prev, unit_title: e.target.value }));
                  }}
                  placeholder="单元标题 (如: Art Class / Animals)"
                  readOnly={readOnly || !detailLoaded}
                  aria-label="单元标题"
                  className="min-h-10 w-[168px] flex-none lg:w-[104px] rounded-[9px] border border-transparent bg-transparent px-2.5 py-1 text-lg font-extrabold text-gray-900 transition-colors hover:border-[#e2e8f2] focus:border-primary-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500 "
                />
                {canWrite && isDirty && (
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-bold text-amber-700">
                    <span className="h-2 w-2 rounded-full bg-amber-500" /> 未保存
                  </span>
                )}
                <div className="flex-1" />
                {canWrite && (
                <div className="ml-auto hidden flex-wrap items-center gap-2 lg:flex">
                  <Button
                    variant="outline"
                    onClick={handleAiExtract}
                    disabled={extracting || !detailLoaded || (renderedImages.length === 0 && r2Pages.length === 0)}
                    className="min-h-10 whitespace-nowrap rounded-[11px] border-primary-200 bg-white text-[13px] font-semibold text-primary-700 hover:bg-primary-50"
                    title="根据已存切图，调用 AI 视觉大模型重新提取并翻译词汇与句型"
                  >
                    {extracting ? <Loader className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2 text-yellow-500" />}
                    {extracting ? '正在 AI 视觉提取...' : <>重新 AI 提取<span className="hidden 2xl:inline">本单元</span></>}
                  </Button>

                  <Button
                    variant="primary"
                    data-tb-write="" onClick={handleSaveUnitContent}
                    disabled={saving || !detailLoaded}
                    className="min-h-10 whitespace-nowrap rounded-[11px] bg-brand-gradient text-[13px] font-bold text-white shadow-[0_4px_14px_rgba(29,111,184,0.28)] hover:opacity-95"
                    title="保存入库并同步 (快捷键 Ctrl+S)"
                  >
                    {saving ? <Loader className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
                    {saving ? '保存中...' : '保存入库'}
                  </Button>
                </div>
                )}
              </div>

              {(detailError || pagesError || loadingDetail) && (
              <div className="shrink-0 space-y-2 px-4 pt-3 sm:px-[18px]">
                <LoadErrorBanner message={detailError} onRetry={() => selectUnit(selectedBookCode, selectedUnitNum, { skipDirtyCheck: true })} />
                <LoadErrorBanner message={pagesError} onRetry={() => loadUnitPages(selectedBookCode, selectedUnitNum)} />
                {loadingDetail && <div className="flex items-center gap-2 text-xs text-gray-500"><Loader className="w-3.5 h-3.5 animate-spin" /> 单元内容加载中，加载完成前不可编辑保存…</div>}
              </div>
              )}

              {/* 切片横向缩略条 */}
              <div className="shrink-0 border-b border-[#e2e8f2] px-4 py-3.5 sm:px-[18px]">
                <div className="mb-2.5 flex flex-wrap items-center gap-2">
                  <h3 className="flex items-center gap-2 text-[13.5px] font-bold text-gray-900">
                    <BookOpen className="w-4 h-4 text-gray-500" /> 课本原图切片
                  </h3>
                  <span className="whitespace-nowrap rounded-full bg-[#f4f8fd] px-2.5 py-1 text-[11.5px] font-semibold text-gray-500">
                    R2 已存 {r2Pages.length} 页{renderedImages.length > 0 ? ` · 待存 ${renderedImages.length} 页` : ''}
                  </span>
                  <div className="flex-1" />
                  {canWrite && r2Pages.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearAllPages}
                      className="inline-flex min-h-10 items-center whitespace-nowrap rounded-[11px] px-2 text-[12.5px] font-semibold text-danger-600 hover:bg-danger-50"
                      title="一键清空本单元所有切图 (重新切片)"
                    >
                      清空切图
                    </button>
                  )}
                </div>

                {renderedImages.length > 0 && (
                  <div className="mb-2.5 flex items-center gap-2 rounded-xl border border-primary-100 bg-primary-50 px-3 py-2 text-[13px] font-bold text-primary-700">
                    <Sparkles className="w-4 h-4 shrink-0 text-primary-500" />
                    <span>本地新切片 ({renderedImages.length} 页) — 点击 AI 提取即可一键入库</span>
                  </div>
                )}

                {loadingPages ? (
                  <div className="flex items-center justify-center gap-3 py-10 text-center text-sm text-gray-400">
                    <Loader className="w-6 h-6 animate-spin text-primary-500" />
                    <span>正在检索 R2 切图...</span>
                  </div>
                ) : (
                  <div className="flex gap-2.5 overflow-x-auto pb-1.5">
                    {renderedImages.length > 0 ? renderedImages.map((img, i) => (
                      <div key={i} className="w-[104px] shrink-0">
                        <div
                          onClick={() => {
                            const list = renderedImages.map((item, idx) => ({
                              url: item.url,
                              title: `本地新切片 (第 ${item.pageNum || (idx + 1)} 页)`
                            }));
                            setPreviewImageModal({ url: img.url, index: i, list });
                          }}
                          className="group relative flex h-[132px] cursor-pointer items-center justify-center overflow-hidden rounded-[11px] border border-[#e2e8f2] bg-[#f4f8fd]"
                        >
                          <img src={img.url} alt={`P${i + 1}`} className="h-full w-full object-contain" />
                          <span className="pointer-events-none absolute inset-0 rounded-[11px] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.1)]" />
                          <span className="absolute bottom-1.5 left-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[10.5px] font-bold text-white">P.{img.pageNum || (i + 1)}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              const list = renderedImages.map((item, idx) => ({
                                url: item.url,
                                title: `本地新切片 (第 ${item.pageNum || (idx + 1)} 页)`
                              }));
                              setPreviewImageModal({ url: img.url, index: i, list });
                            }}
                            className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-[9px] text-xs font-semibold text-gray-500 hover:bg-[#f4f8fd] hover:text-primary-700"
                          >
                            <Eye className="w-3.5 h-3.5" /> 放大
                          </button>
                          <button
                            type="button"
                            data-tb-write="" onClick={(e) => { e.stopPropagation(); setRenderedImages(prev => prev.filter((_, idx) => idx !== i)); }}
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px] text-gray-400 transition-colors hover:bg-danger-50 hover:text-danger-600"
                            title="移除此切片"
                            aria-label="移除此切片"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="flex items-center gap-1" title="修改切片对应的课本印刷页码">
                          <span className="text-xs font-bold text-gray-500">P.</span>
                          <input
                            type="number"
                            min="1"
                            max="999"
                            value={img.pageNum || (i + 1)}
                            onChange={(e) => {
                              const val = e.target.value ? parseInt(e.target.value, 10) : '';
                              setRenderedImages(prev => prev.map((item, idx) => idx === i ? { ...item, pageNum: val } : item));
                            }}
                            aria-label="切片页码"
                            className="min-h-10 w-full min-w-0 rounded-[9px] border border-[#e2e8f2] px-1 text-center text-xs font-bold focus:outline-none focus:ring-1 focus:ring-primary-500"
                          />
                        </div>
                      </div>
                    )) : r2Pages.map(p => (
                      <div key={p.key || p.page_num} className="w-[104px] shrink-0">
                        <div
                          onClick={() => {
                            const list = r2Pages.map((item) => ({
                              url: item.url,
                              title: `课本切片 (第 ${item.page_num} 页)`
                            }));
                            const curIdx = r2Pages.findIndex(x => (x.key || x.page_num) === (p.key || p.page_num));
                            setPreviewImageModal({ url: p.url, index: curIdx >= 0 ? curIdx : 0, list });
                          }}
                          className="relative flex h-[132px] cursor-pointer items-center justify-center overflow-hidden rounded-[11px] border border-[#e2e8f2] bg-[#f4f8fd]"
                        >
                          <img src={p.url} alt={`Page ${p.page_num}`} className="h-full w-full object-contain" />
                          <span className="pointer-events-none absolute inset-0 rounded-[11px] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.1)]" />
                          <span className="absolute bottom-1.5 left-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[10.5px] font-bold text-white">P.{p.page_num}</span>
                        </div>
                        <div className="mt-1 flex items-center gap-1">
                          <span className="whitespace-nowrap text-xs font-bold text-gray-700">P.{p.page_num}</span>
                          <button
                            type="button"
                            onClick={() => {
                              const list = r2Pages.map((item) => ({
                                url: item.url,
                                title: `课本切片 (第 ${item.page_num} 页)`
                              }));
                              const curIdx = r2Pages.findIndex(x => (x.key || x.page_num) === (p.key || p.page_num));
                              setPreviewImageModal({ url: p.url, index: curIdx >= 0 ? curIdx : 0, list });
                            }}
                            className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-[9px] text-xs font-semibold text-gray-500 hover:bg-[#f4f8fd] hover:text-primary-700"
                          >
                            <Eye className="w-3.5 h-3.5" /> 放大
                          </button>
                          <button
                            type="button"
                            data-tb-write="" onClick={(e) => { e.stopPropagation(); handleDeletePageImg(p); }}
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px] text-gray-400 transition-colors hover:bg-danger-50 hover:text-danger-600"
                            title={`删除第 ${p.page_num} 页`}
                            aria-label={`删除第 ${p.page_num} 页切图`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                    {canWrite && (
                      <label className={`flex h-[132px] w-[104px] shrink-0 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[11px] border-[1.5px] border-dashed border-primary-200 bg-[#f7fbff] px-2 text-center text-[12.5px] font-bold text-primary-700 transition-colors hover:bg-primary-50 ${rendering ? 'opacity-70' : ''}`}>
                        <Upload className="w-5 h-5" />
                        <span>{rendering ? renderProgress : '上传 PDF 切片'}</span>
                        <input
                          type="file" accept="application/pdf"
                          onChange={handlePdfUpload} className="hidden" disabled={rendering}
                        />
                      </label>
                    )}
                    {renderedImages.length === 0 && r2Pages.length === 0 && (
                      <div className="flex min-w-[180px] flex-1 flex-col items-start justify-center gap-1 px-2 text-gray-400">
                        <p className="text-sm font-medium text-gray-600">该单元暂无切片图片</p>
                        <p className="text-xs">{readOnly ? '该单元暂无可查看的切片' : '点「上传 PDF 切片」自动切图并 AI 提取'}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 知识点编辑 (Tabs) */}
              <div className="flex min-h-0 flex-1 flex-col">

                  {/* Tabs */}
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-4 pt-2.5 sm:px-[18px]">
                    <div className="flex gap-1 overflow-x-auto">
                      <button
                        type="button"
                        onClick={() => setActiveTab('vocab')}
                        className={`flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-[11px] px-2 text-[13px] font-semibold sm:px-3.5 sm:text-sm transition-colors sm:px-3.5 ${
                          activeTab === 'vocab'
                            ? 'bg-[#f4f8fd] text-primary-700 shadow-[inset_0_-2.5px_0_#1d6fb8]'
                            : 'text-gray-500 hover:text-gray-800'
                        }`}
                      >
                        🔤 核心词汇 
                        <Badge variant={activeTab === 'vocab' ? 'primary' : 'secondary'} className="whitespace-nowrap rounded-full px-1.5 py-0 text-[11px]">
                          {(unitDetail.vocab || []).length}
                        </Badge>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('patterns')}
                        className={`flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-[11px] px-2 text-[13px] font-semibold sm:px-3.5 sm:text-sm transition-colors sm:px-3.5 ${
                          activeTab === 'patterns'
                            ? 'bg-[#f4f8fd] text-primary-700 shadow-[inset_0_-2.5px_0_#1d6fb8]'
                            : 'text-gray-500 hover:text-gray-800'
                        }`}
                      >
                        💬 重点句型
                        <Badge variant={activeTab === 'patterns' ? 'primary' : 'secondary'} className="whitespace-nowrap rounded-full px-1.5 py-0 text-[11px]">
                          {(unitDetail.patterns || []).length}
                        </Badge>
                      </button>

                      {/* 自然拼读特有 Tab */}
                      {schemaType === 'phonics' && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('phonics')}
                          className={`flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-[11px] px-2 text-[13px] font-semibold sm:px-3.5 sm:text-sm transition-colors sm:px-3.5 ${
                          activeTab === 'phonics'
                            ? 'bg-[#f4f8fd] text-primary-700 shadow-[inset_0_-2.5px_0_#1d6fb8]'
                            : 'text-gray-500 hover:text-gray-800'
                        }`}
                        >
                          🔠 拼读与音素
                          <Badge variant={activeTab === 'phonics' ? 'primary' : 'secondary'} className="whitespace-nowrap rounded-full px-1.5 py-0 text-[11px]">
                            {((unitDetail.extra_content?.letters || []).length) + ((unitDetail.extra_content?.sounds || []).length) + ((unitDetail.extra_content?.blending_words || []).length)}
                          </Badge>
                        </button>
                      )}

                      {/* 分级阅读特有 Tab */}
                      {schemaType === 'graded_reader' && (
                        <button
                          type="button"
                          onClick={() => setActiveTab('reading')}
                          className={`flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-[11px] px-2 text-[13px] font-semibold sm:px-3.5 sm:text-sm transition-colors sm:px-3.5 ${
                          activeTab === 'reading'
                            ? 'bg-[#f4f8fd] text-primary-700 shadow-[inset_0_-2.5px_0_#1d6fb8]'
                            : 'text-gray-500 hover:text-gray-800'
                        }`}
                        >
                          📖 故事理解与问答
                          <Badge variant={activeTab === 'reading' ? 'primary' : 'secondary'} className="whitespace-nowrap rounded-full px-1.5 py-0 text-[11px]">
                            {(unitDetail.extra_content?.comprehension_questions || []).length}
                          </Badge>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setActiveTab('grammar')}
                        className={`flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-[11px] px-2 text-[13px] font-semibold sm:px-3.5 sm:text-sm transition-colors sm:px-3.5 ${
                          activeTab === 'grammar'
                            ? 'bg-[#f4f8fd] text-primary-700 shadow-[inset_0_-2.5px_0_#1d6fb8]'
                            : 'text-gray-500 hover:text-gray-800'
                        }`}
                      >
                        📐 语法焦点
                        <Badge variant={activeTab === 'grammar' ? 'primary' : 'secondary'} className="whitespace-nowrap rounded-full px-1.5 py-0 text-[11px]">
                          {(unitDetail.grammar || []).length}
                        </Badge>
                      </button>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isDirty ? (
                        <span className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-700">
                          <span className="h-2 w-2 rounded-full bg-amber-500" /> 未保存
                        </span>
                      ) : lastSavedTime ? (
                        <span className="flex items-center gap-1 whitespace-nowrap rounded-full border border-success-200 bg-[#effaf4] px-2.5 py-1 text-[11px] font-medium text-success-700">
                          <Check className="w-3 h-3 text-green-600" /> 已保存 {lastSavedTime}
                        </span>
                      ) : null}

                      {activeTab === 'vocab' && (
                        <Button variant="ghost" size="sm" data-tb-write="" onClick={addVocabItem} className="min-h-10 whitespace-nowrap rounded-[11px] border border-primary-200 bg-white font-semibold text-primary-700 hover:bg-primary-50">
                          <Plus className="w-4 h-4 mr-1" /> 添加词汇
                        </Button>
                      )}
                      {activeTab === 'patterns' && (
                        <Button variant="ghost" size="sm" data-tb-write="" onClick={addPatternItem} className="min-h-10 whitespace-nowrap rounded-[11px] border border-primary-200 bg-white font-semibold text-primary-700 hover:bg-primary-50">
                          <Plus className="w-4 h-4 mr-1" /> 添加句型
                        </Button>
                      )}
                      {activeTab === 'phonics' && (
                        <Button variant="ghost" size="sm" data-tb-write="" onClick={() => addExtraItem('blending_words', { word: '', translation: '', phonemes: [], is_core: true })} className="min-h-10 whitespace-nowrap rounded-[11px] border border-primary-200 bg-white font-semibold text-primary-700 hover:bg-primary-50">
                          <Plus className="w-4 h-4 mr-1" /> 添加拼读词
                        </Button>
                      )}
                      {activeTab === 'reading' && (
                        <Button variant="ghost" size="sm" data-tb-write="" onClick={() => addExtraItem('comprehension_questions', { question: '', answer: '', translation: '' })} className="min-h-10 whitespace-nowrap rounded-[11px] border border-primary-200 bg-white font-semibold text-primary-700 hover:bg-primary-50">
                          <Plus className="w-4 h-4 mr-1" /> 添加提问
                        </Button>
                      )}
                      {activeTab === 'grammar' && (
                        <Button variant="ghost" size="sm" data-tb-write="" onClick={addGrammarItem} className="min-h-10 whitespace-nowrap rounded-[11px] border border-primary-200 bg-white font-semibold text-primary-700 hover:bg-primary-50">
                          <Plus className="w-4 h-4 mr-1" /> 添加语法
                        </Button>
                      )}

                      <Button
                        variant="outline"
                        size="sm"
                        data-tb-write="" onClick={handleSaveUnitContent}
                        disabled={saving}
                        className="min-h-10 whitespace-nowrap rounded-[11px] border-[#e2e8f2] bg-white font-semibold text-gray-700 hover:bg-gray-50"
                        title="保存当前单元修改 (快捷键 Ctrl+S)"
                      >
                        {saving ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        {saving ? '保存中...' : '保存修改'}
                      </Button>
                    </div>
                  </div>

                  {/* Tab 内容区 */}
                  <div className="min-h-0 flex-1 bg-[#f4f8fd] px-4 py-3.5 sm:px-[18px] lg:overflow-y-auto">
                    {/* 词汇列表 */}
                    {activeTab === 'vocab' && (
                      <div className="space-y-3">
                        {(unitDetail.vocab || []).length === 0 ? (
                          <div className="py-12 text-center text-sm text-gray-400">暂无词汇数据，请点击「添加词汇」或「AI 视觉提取」</div>
                        ) : (
                          (unitDetail.vocab || []).map((v, i) => (
                            <div key={i} className="group flex flex-wrap items-center gap-2 rounded-xl border border-[#e2e8f2] bg-white p-2.5">
                              <button
                                type="button"
                                data-tb-write="" onClick={() => updateVocabItem(i, 'is_core', !v.is_core)}
                                className={`min-h-10 shrink-0 whitespace-nowrap rounded-[7px] px-2.5 text-[11.5px] font-extrabold transition-colors ${
                                  v.is_core ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-gray-100 text-gray-500 border border-gray-200'
                                }`}
                                title="切换是否为核心重点词"
                              >
                                {v.is_core ? '⭐ 核心' : '普通'}
                              </button>

                              <input
                                type="text"
                                value={v.word || ''}
                                onChange={(e) => updateVocabItem(i, 'word', e.target.value)}
                                placeholder="英文单词"
                                className="min-h-10 min-w-[110px] flex-1 rounded-[9px] border border-[#e2e8f2] bg-white px-3 py-1.5 text-sm font-bold text-gray-900 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500"
                              />

                              <input
                                type="text"
                                value={v.translation || ''}
                                onChange={(e) => updateVocabItem(i, 'translation', e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    if (i === (unitDetail.vocab || []).length - 1) {
                                      addVocabItem();
                                    }
                                  }
                                }}
                                placeholder="中文释义"
                                className="min-h-10 min-w-[100px] flex-1 rounded-[9px] border border-[#e2e8f2] bg-white px-3 py-1.5 text-sm text-gray-700 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 sm:w-36 sm:flex-none"
                              />

                              <div className="flex min-h-10 shrink-0 items-center gap-1 rounded-[7px] border border-purple-200 bg-purple-50 px-2" title="课本所在页码">
                                <span className="text-xs font-bold text-purple-700">P.</span>
                                <input
                                  type="number"
                                  min="1"
                                  max="999"
                                  value={v.page || ''}
                                  onChange={(e) => updateVocabItem(i, 'page', e.target.value ? parseInt(e.target.value, 10) : '')}
                                  placeholder="页"
                                  className="w-10 text-xs font-bold bg-transparent text-purple-900 focus:outline-none"
                                />
                              </div>

                              <button
                                type="button"
                                data-tb-write="" onClick={() => removeVocabItem(i)}
                                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px] text-gray-400 transition-colors hover:bg-danger-50 hover:text-danger-600 opacity-70 hover:opacity-100 focus-visible:opacity-100"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))
                        )}

                        {/* 词汇列表底部快速操作条 */}
                        {(unitDetail.vocab || []).length > 0 && (
                          <div className="pt-2 flex items-center justify-between border-t border-gray-200/80 mt-4">
                            <Button variant="ghost" size="sm" data-tb-write="" onClick={addVocabItem} className="min-h-10 whitespace-nowrap rounded-[11px] font-bold text-primary-600 hover:bg-primary-50">
                              <Plus className="w-4 h-4 mr-1" /> 继续添加词汇
                            </Button>
                            <Button
                              variant={isDirty ? "success" : "secondary"}
                              size="sm"
                              data-tb-write="" onClick={handleSaveUnitContent}
                              disabled={saving}
                              className="min-h-10 whitespace-nowrap rounded-[11px] bg-brand-gradient font-bold text-white shadow-sm hover:opacity-95"
                              title="保存当前单元词汇 (快捷键 Ctrl+S)"
                            >
                              {saving ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                              {saving ? '保存中...' : '保存词汇修改 (Ctrl+S)'}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 句型列表 */}
                    {activeTab === 'patterns' && (
                      <div className="space-y-3">
                        {(unitDetail.patterns || []).length === 0 ? (
                          <div className="py-12 text-center text-sm text-gray-400">暂无句型数据，请点击「添加句型」或「AI 视觉提取」</div>
                        ) : (
                          (unitDetail.patterns || []).map((p, i) => (
                            <div key={i} className="p-4 bg-white border border-gray-200 rounded-xl shadow-sm hover:shadow-md transition-shadow space-y-3 group relative">
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <Badge variant="secondary" className="bg-blue-50 text-blue-700 border-blue-100 font-bold">句型 {i + 1}</Badge>
                                  <div className="flex items-center gap-1 bg-green-50 px-2 py-0.5 rounded-lg border border-green-200" title="课本所在页码">
                                    <span className="text-xs font-bold text-green-700">P.</span>
                                    <input
                                      type="number"
                                      min="1"
                                      max="999"
                                      value={p.page || ''}
                                      onChange={(e) => updatePatternItem(i, 'page', e.target.value ? parseInt(e.target.value, 10) : '')}
                                      placeholder="页"
                                      className="w-10 text-xs font-bold bg-transparent text-green-900 focus:outline-none"
                                    />
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  data-tb-write="" onClick={() => removePatternItem(i)}
                                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px] text-gray-400 transition-colors hover:bg-danger-50 hover:text-danger-600 opacity-70 hover:opacity-100 focus-visible:opacity-100"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                              <input
                                type="text"
                                value={p.pattern || ''}
                                onChange={(e) => updatePatternItem(i, 'pattern', e.target.value)}
                                placeholder="英文句型 (如: I have a pencil.)"
                                className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none font-bold text-gray-900 transition-colors"
                              />
                              <input
                                type="text"
                                value={p.translation || ''}
                                onChange={(e) => updatePatternItem(i, 'translation', e.target.value)}
                                placeholder="中文翻译 (如: 我有一支铅笔。)"
                                className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none text-gray-700 transition-colors"
                              />
                            </div>
                          ))
                        )}

                        {/* 句型列表底部快速操作条 */}
                        {(unitDetail.patterns || []).length > 0 && (
                          <div className="pt-2 flex items-center justify-between border-t border-gray-200/80 mt-4">
                            <Button variant="ghost" size="sm" data-tb-write="" onClick={addPatternItem} className="min-h-10 whitespace-nowrap rounded-[11px] font-bold text-primary-600 hover:bg-primary-50">
                              <Plus className="w-4 h-4 mr-1" /> 继续添加句型
                            </Button>
                            <Button
                              variant={isDirty ? "success" : "secondary"}
                              size="sm"
                              data-tb-write="" onClick={handleSaveUnitContent}
                              disabled={saving}
                              className="min-h-10 whitespace-nowrap rounded-[11px] bg-brand-gradient font-bold text-white shadow-sm hover:opacity-95"
                              title="保存当前单元句型 (快捷键 Ctrl+S)"
                            >
                              {saving ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                              {saving ? '保存中...' : '保存句型修改 (Ctrl+S)'}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 自然拼读内容区 */}
                    {activeTab === 'phonics' && (
                      <div className="space-y-5">
                        {/* 1. 目标字母 (Letters) */}
                        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                              🔤 目标字母 (Letters)
                              <Badge variant="secondary" className="text-[10px]">{(unitDetail.extra_content?.letters || []).length}</Badge>
                            </span>
                            <Button variant="ghost" size="sm" data-tb-write="" onClick={() => addExtraItem('letters', { letter: '', sound: '', uppercase: '', lowercase: '' })} className="h-7 text-xs text-primary-600">
                              <Plus className="w-3.5 h-3.5 mr-1" /> 加字母
                            </Button>
                          </div>
                          {(unitDetail.extra_content?.letters || []).length === 0 ? (
                            <div className="text-xs text-gray-400 py-2">暂无目标字母，点击右上角添加或重新 AI 提取</div>
                          ) : (
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                              {(unitDetail.extra_content?.letters || []).map((l, i) => (
                                <div key={i} className="flex items-center gap-2 p-2 bg-gray-50 border border-gray-200 rounded-lg">
                                  <input
                                    type="text"
                                    value={l.letter || ''}
                                    onChange={e => updateExtraField('letters', i, 'letter', e.target.value)}
                                    placeholder="字母 Aa"
                                    className="w-16 px-2 py-1 text-xs border border-gray-200 rounded bg-white font-bold"
                                  />
                                  <input
                                    type="text"
                                    value={l.sound || ''}
                                    onChange={e => updateExtraField('letters', i, 'sound', e.target.value)}
                                    placeholder="发音 /æ/"
                                    className="flex-1 px-2 py-1 text-xs border border-gray-200 rounded bg-white text-gray-600"
                                  />
                                  <button data-tb-write="" onClick={() => removeExtraItem('letters', i)} className="text-gray-300 hover:text-danger-600 p-1">
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* 2. 发音规律 (Sounds) */}
                        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                              🔊 音素与发音规律 (Sounds & Rules)
                              <Badge variant="secondary" className="text-[10px]">{(unitDetail.extra_content?.sounds || []).length}</Badge>
                            </span>
                            <Button variant="ghost" size="sm" data-tb-write="" onClick={() => addExtraItem('sounds', { sound: '', phonics_rule: '', example_words: [] })} className="h-7 text-xs text-primary-600">
                              <Plus className="w-3.5 h-3.5 mr-1" /> 加音素
                            </Button>
                          </div>
                          {(unitDetail.extra_content?.sounds || []).length === 0 ? (
                            <div className="text-xs text-gray-400 py-2">暂无音素规律</div>
                          ) : (
                            <div className="space-y-2">
                              {(unitDetail.extra_content?.sounds || []).map((s, i) => (
                                <div key={i} className="flex items-center gap-2 p-2 bg-gray-50 border border-gray-200 rounded-lg">
                                  <input
                                    type="text"
                                    value={s.sound || ''}
                                    onChange={e => updateExtraField('sounds', i, 'sound', e.target.value)}
                                    placeholder="音标 /æ/"
                                    className="w-20 px-2 py-1 text-xs border border-gray-200 rounded bg-white font-bold"
                                  />
                                  <input
                                    type="text"
                                    value={s.phonics_rule || ''}
                                    onChange={e => updateExtraField('sounds', i, 'phonics_rule', e.target.value)}
                                    placeholder="拼读发音规律描述"
                                    className="flex-1 px-2 py-1 text-xs border border-gray-200 rounded bg-white text-gray-700"
                                  />
                                  <button data-tb-write="" onClick={() => removeExtraItem('sounds', i)} className="text-gray-300 hover:text-danger-600 p-1">
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* 3. 拼读拆分生词 (Blending Words) */}
                        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                              🧩 拼读目标生词 (Blending Words)
                              <Badge variant="secondary" className="text-[10px]">{(unitDetail.extra_content?.blending_words || []).length}</Badge>
                            </span>
                            <Button variant="ghost" size="sm" data-tb-write="" onClick={() => addExtraItem('blending_words', { word: '', translation: '', phonemes: [], is_core: true })} className="h-7 text-xs text-primary-600">
                              <Plus className="w-3.5 h-3.5 mr-1" /> 加拼读词
                            </Button>
                          </div>
                          {(unitDetail.extra_content?.blending_words || []).length === 0 ? (
                            <div className="text-xs text-gray-400 py-2">暂无拼读词汇</div>
                          ) : (
                            <div className="space-y-2">
                              {(unitDetail.extra_content?.blending_words || []).map((b, i) => (
                                <div key={i} className="flex items-center gap-2 p-2 bg-gray-50 border border-gray-200 rounded-lg">
                                  <input
                                    type="text"
                                    value={b.word || ''}
                                    onChange={e => updateExtraField('blending_words', i, 'word', e.target.value)}
                                    placeholder="单词 cat"
                                    className="w-28 px-2 py-1 text-xs border border-gray-200 rounded bg-white font-bold"
                                  />
                                  <input
                                    type="text"
                                    value={b.translation || ''}
                                    onChange={e => updateExtraField('blending_words', i, 'translation', e.target.value)}
                                    placeholder="中文翻译 猫"
                                    className="flex-1 px-2 py-1 text-xs border border-gray-200 rounded bg-white text-gray-700"
                                  />
                                  <input
                                    type="text"
                                    value={Array.isArray(b.phonemes) ? b.phonemes.join('-') : (b.phonemes || '')}
                                    onChange={e => updateExtraField('blending_words', i, 'phonemes', e.target.value.split('-').map(x => x.trim()).filter(Boolean))}
                                    placeholder="音素拆分 c-a-t"
                                    className="w-28 px-2 py-1 text-xs border border-gray-200 rounded bg-white font-mono text-gray-500"
                                  />
                                  <button data-tb-write="" onClick={() => removeExtraItem('blending_words', i)} className="text-gray-300 hover:text-danger-600 p-1">
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* 4. 视读词 (Sight Words) */}
                        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                              👀 常见视读词 (Sight Words)
                              <Badge variant="secondary" className="text-[10px]">{(unitDetail.extra_content?.sight_words || []).length}</Badge>
                            </span>
                            <Button variant="ghost" size="sm" data-tb-write="" onClick={() => addExtraItem('sight_words', { word: '', translation: '' })} className="h-7 text-xs text-primary-600">
                              <Plus className="w-3.5 h-3.5 mr-1" /> 加视读词
                            </Button>
                          </div>
                          {(unitDetail.extra_content?.sight_words || []).length === 0 ? (
                            <div className="text-xs text-gray-400 py-2">暂无视读词</div>
                          ) : (
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                              {(unitDetail.extra_content?.sight_words || []).map((sw, i) => (
                                <div key={i} className="flex items-center gap-2 p-2 bg-gray-50 border border-gray-200 rounded-lg">
                                  <input
                                    type="text"
                                    value={sw.word || ''}
                                    onChange={e => updateExtraField('sight_words', i, 'word', e.target.value)}
                                    placeholder="the"
                                    className="w-20 px-2 py-1 text-xs border border-gray-200 rounded bg-white font-bold"
                                  />
                                  <input
                                    type="text"
                                    value={sw.translation || ''}
                                    onChange={e => updateExtraField('sight_words', i, 'translation', e.target.value)}
                                    placeholder="释义"
                                    className="flex-1 px-2 py-1 text-xs border border-gray-200 rounded bg-white text-gray-600"
                                  />
                                  <button data-tb-write="" onClick={() => removeExtraItem('sight_words', i)} className="text-gray-300 hover:text-danger-600 p-1">
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 分级阅读内容区 */}
                    {activeTab === 'reading' && (
                      <div className="space-y-4">
                        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-2">
                          <label className="block text-xs font-bold text-gray-700">📖 故事核心概要 (Story Summary)</label>
                          <textarea
                            value={unitDetail.extra_content?.story_summary || ''}
                            readOnly={readOnly || !detailLoaded}
                            onChange={e => {
                              if (!canWrite || !detailLoaded) return;
                              setIsDirty(true);
                              const val = e.target.value;
                              setUnitDetail(prev => ({
                                ...prev,
                                extra_content: { ...(prev.extra_content || {}), story_summary: val }
                              }));
                            }}
                            rows={3}
                            placeholder="填写或由 AI 提取的故事梗概与核心大意..."
                            className="w-full px-3 py-2 text-xs border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
                          />
                        </div>

                        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-gray-800">❓ 故事理解与互动问答</span>
                            <Button variant="ghost" size="sm" data-tb-write="" onClick={() => addExtraItem('comprehension_questions', { question: '', answer: '', translation: '' })} className="h-7 text-xs text-primary-600">
                              <Plus className="w-3.5 h-3.5 mr-1" /> 加提问
                            </Button>
                          </div>
                          {(unitDetail.extra_content?.comprehension_questions || []).length === 0 ? (
                            <div className="text-xs text-gray-400 py-4 text-center">暂无绘本问答要点</div>
                          ) : (
                            (unitDetail.extra_content?.comprehension_questions || []).map((q, i) => (
                              <div key={i} className="p-3 bg-gray-50 border border-gray-200 rounded-xl space-y-2">
                                <div className="flex items-center justify-between">
                                  <Badge variant="secondary" className="text-[10px]">问答 {i + 1}</Badge>
                                  <button data-tb-write="" onClick={() => removeExtraItem('comprehension_questions', i)} className="text-gray-300 hover:text-danger-600 p-1">
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                                <input
                                  type="text"
                                  value={q.question || ''}
                                  onChange={e => updateExtraField('comprehension_questions', i, 'question', e.target.value)}
                                  placeholder="英文提问 (What did the rabbit do?)"
                                  className="w-full px-2.5 py-1 text-xs border border-gray-200 rounded bg-white font-bold"
                                />
                                <input
                                  type="text"
                                  value={q.answer || ''}
                                  onChange={e => updateExtraField('comprehension_questions', i, 'answer', e.target.value)}
                                  placeholder="参考答案 (It hopped away.)"
                                  className="w-full px-2.5 py-1 text-xs border border-gray-200 rounded bg-white text-gray-700"
                                />
                                <input
                                  type="text"
                                  value={q.translation || ''}
                                  onChange={e => updateExtraField('comprehension_questions', i, 'translation', e.target.value)}
                                  placeholder="中文翻译 (兔子做了什么？)"
                                  className="w-full px-2.5 py-1 text-xs border border-gray-200 rounded bg-white text-gray-500"
                                />
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    )}

                    {/* 语法列表 */}
                    {activeTab === 'grammar' && (
                      <div className="space-y-3">
                        {(unitDetail.grammar || []).length === 0 ? (
                          <div className="py-12 text-center text-sm text-gray-400">暂无语法数据，请点击「添加语法」或「AI 视觉提取」</div>
                        ) : (
                          (unitDetail.grammar || []).map((g, i) => (
                            <div key={i} className="p-4 bg-white border border-gray-200 rounded-xl shadow-sm hover:shadow-md transition-shadow space-y-3 group relative">
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <Badge variant="secondary" className="bg-emerald-50 text-emerald-700 border-emerald-100 font-bold">语法点 {i + 1}</Badge>
                                  <div className="flex items-center gap-1 shrink-0 bg-purple-50 px-2 py-0.5 rounded-lg border border-purple-200" title="课本所在页码">
                                    <span className="text-xs font-bold text-purple-700">P.</span>
                                    <input
                                      type="number"
                                      min="1"
                                      max="999"
                                      value={g.page || ''}
                                      onChange={(e) => updateGrammarItem(i, 'page', e.target.value ? parseInt(e.target.value, 10) : '')}
                                      placeholder="页"
                                      className="w-10 text-xs font-bold bg-transparent text-purple-900 focus:outline-none"
                                    />
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  data-tb-write="" onClick={() => removeGrammarItem(i)}
                                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px] text-gray-400 transition-colors hover:bg-danger-50 hover:text-danger-600 opacity-70 hover:opacity-100 focus-visible:opacity-100"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                              <input
                                type="text"
                                value={g.point || ''}
                                onChange={(e) => updateGrammarItem(i, 'point', e.target.value)}
                                placeholder="语法要点 (如: Simple Present / Countable Nouns)"
                                className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none font-bold text-gray-900 transition-colors"
                              />
                              <input
                                type="text"
                                value={g.example || ''}
                                onChange={(e) => updateGrammarItem(i, 'example', e.target.value)}
                                placeholder="例句 (如: Do you have paper? Yes, I do.)"
                                className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none text-gray-700 transition-colors"
                              />
                            </div>
                          ))
                        )}

                        {/* 语法列表底部快速操作条 */}
                        {(unitDetail.grammar || []).length > 0 && (
                          <div className="pt-2 flex items-center justify-between border-t border-gray-200/80 mt-4">
                            <Button variant="ghost" size="sm" data-tb-write="" onClick={addGrammarItem} className="min-h-10 whitespace-nowrap rounded-[11px] font-bold text-primary-600 hover:bg-primary-50">
                              <Plus className="w-4 h-4 mr-1" /> 继续添加语法
                            </Button>
                            <Button
                              variant={isDirty ? "success" : "secondary"}
                              size="sm"
                              data-tb-write="" onClick={handleSaveUnitContent}
                              disabled={saving}
                              className="min-h-10 whitespace-nowrap rounded-[11px] bg-brand-gradient font-bold text-white shadow-sm hover:opacity-95"
                              title="保存当前单元语法 (快捷键 Ctrl+S)"
                            >
                              {saving ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                              {saving ? '保存中...' : '保存语法修改 (Ctrl+S)'}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
              </div>
            </section>
          )}
        </div>

      </div>

      {/* 底部双面板常驻书架页（Roger 定版）：向导六步 + 健康待办 */}
      <div className="mt-3 grid shrink-0 gap-3 lg:grid-cols-2">
        <section className="rounded-2xl border border-[#e2e8f2] bg-white p-4 shadow-[0_1px_3px_rgba(22,35,58,0.05)]" aria-label="新增教材向导进度">
          <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-bold text-gray-900">新增教材向导</h2>
          {canWrite && <button type="button" onClick={() => { setUnifiedTab('wizard'); setShowAddWizard(true); }} className="min-h-10 whitespace-nowrap rounded-[11px] px-2 text-[13px] font-semibold text-primary-600 hover:bg-primary-50">继续草稿 / 新增</button>}</div>
          <ol className="mt-2 flex flex-wrap gap-1.5 text-[11.5px] font-semibold text-gray-600">
            {['基本信息','PDF 切片识别','结构确认','AI 提取','知识点确认','发布'].map((t,i) => <li key={t} className="whitespace-nowrap rounded-full bg-[#f4f8fd] px-2.5 py-1">{i+1} {t}</li>)}
          </ol>
          <p className="mt-2 text-xs text-gray-500">编排 Unit/Lesson/Chapter/自定义 · 目录页定位验偏移 · 低置信带警告继续 · 发布警告勾选确认</p>
        </section>
        <section className="rounded-2xl border border-[#e2e8f2] bg-white p-4 shadow-[0_1px_3px_rgba(22,35,58,0.05)]" aria-label="健康与待办">
          <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-bold text-gray-900">健康与待办</h2>
          <button type="button" onClick={() => { setUnifiedTab('health'); loadHealth(); }} className="min-h-10 whitespace-nowrap rounded-[11px] px-2 text-[13px] font-semibold text-primary-600 hover:bg-primary-50">查看健康与授权</button></div>
          <p className="mt-2 text-xs leading-5 text-gray-600">双读 diff {health?.dual?.diff_items ?? '未加载'} · orphan {kpiOrphan ?? '未加载'} · 知识点 kp {kpiKp ?? '未加载'} · legacy-usage 观察中。未加载不编数，点上方加载只读健康数据。</p>
        </section>
      </div>

      {/* 手机底部操作条：AI 提取 / 保存入库（48px，org 只读不显示） */}
      {canWrite && selectedUnitNum !== null && unitDetail && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex gap-2.5 border-t border-[#e2e8f2] bg-white/95 px-3.5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
          <Button
            variant="outline"
            onClick={handleAiExtract}
            disabled={extracting || !detailLoaded || (renderedImages.length === 0 && r2Pages.length === 0)}
            className="min-h-12 flex-1 whitespace-nowrap rounded-[11px] border-primary-200 bg-white text-[15px] font-semibold text-primary-700 hover:bg-primary-50"
          >
            {extracting ? <Loader className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2 text-yellow-500" />}
            {extracting ? 'AI 提取中...' : 'AI 提取'}
          </Button>
          <Button
            variant="primary"
            data-tb-write="" onClick={handleSaveUnitContent}
            disabled={saving || !detailLoaded}
            className="min-h-12 flex-1 whitespace-nowrap rounded-[11px] bg-brand-gradient text-[15px] font-bold text-white shadow-[0_4px_14px_rgba(29,111,184,0.28)] hover:opacity-95"
          >
            {saving ? <Loader className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
            {saving ? '保存中...' : '保存入库'}
          </Button>
        </div>
      )}

      {/* 图片放大灯箱 Modal */}
      {previewImageModal && (() => {
        const currentUrl = typeof previewImageModal === 'string' ? previewImageModal : previewImageModal.url;
        const currentTitle = typeof previewImageModal === 'object' ? previewImageModal.title : null;
        const list = previewImageModal?.list;
        const index = previewImageModal?.index;
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/85 backdrop-blur-md flex items-center justify-center p-4 select-none animate-in fade-in duration-150"
            onClick={() => setPreviewImageModal(null)}
          >
            {/* 上一张按钮 */}
            {list && list.length > 1 && (
              <button
                type="button"
                onClick={handleTbModalPrev}
                disabled={!tbModalHasPrev}
                className={`absolute left-3 md:left-8 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full flex items-center justify-center transition-all z-10 backdrop-blur-md border border-white/25 ${
                  tbModalHasPrev
                    ? 'bg-white/15 hover:bg-white/30 text-white hover:scale-105 active:scale-95 shadow-xl cursor-pointer'
                    : 'bg-white/5 text-white/20 cursor-not-allowed border-white/10'
                }`}
                title="上一张 (←)"
              >
                <ChevronLeft className="w-7 h-7" />
              </button>
            )}

            {/* 下一张按钮 */}
            {list && list.length > 1 && (
              <button
                type="button"
                onClick={handleTbModalNext}
                disabled={!tbModalHasNext}
                className={`absolute right-3 md:right-8 top-1/2 -translate-y-1/2 w-12 h-12 rounded-full flex items-center justify-center transition-all z-10 backdrop-blur-md border border-white/25 ${
                  tbModalHasNext
                    ? 'bg-white/15 hover:bg-white/30 text-white hover:scale-105 active:scale-95 shadow-xl cursor-pointer'
                    : 'bg-white/5 text-white/20 cursor-not-allowed border-white/10'
                }`}
                title="下一张 (→)"
              >
                <ChevronRight className="w-7 h-7" />
              </button>
            )}

            <div className="relative max-w-5xl max-h-[95vh] bg-white rounded-2xl overflow-hidden p-2 shadow-2xl flex flex-col items-center" onClick={e => e.stopPropagation()}>
              <button
                onClick={() => setPreviewImageModal(null)}
                className="absolute top-4 right-4 bg-black/60 text-white rounded-full p-2 hover:bg-black/90 transition-colors z-20 cursor-pointer"
                title="关闭 (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
              <img src={currentUrl} alt="Preview" className="max-h-[85vh] w-auto mx-auto object-contain rounded-xl" />
              {currentTitle && (
                <div className="text-gray-700 text-xs font-bold mt-2 pb-1 flex items-center gap-2">
                  <span>{currentTitle}</span>
                  {list && list.length > 1 && (
                    <span className="text-gray-400 font-mono">
                      ({(index ?? 0) + 1} / {list.length})
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* 整本 PDF 批量导入 Modal */}
      {canWrite && showBatchBookModal && selectedBookCode && (
        <BatchBookImportModal
          bookCode={selectedBookCode}
          bookName={selectedBook?.name || selectedBookCode}
          bookSchema={selectedBook?.content_schema}
          onSync={() => selectBook(selectedBookCode, { skipDirtyCheck: true, force: true })}
          onClose={() => {
            setShowBatchBookModal(false);
            selectBook(selectedBookCode, { skipDirtyCheck: true, force: true });
          }}
        />
      )}

      {/* 教材库 AI 设置（scope=textbooks 独立配置，只影响教材提取） */}
      {canWrite && showAiSettingsModal && (
        <AiSettingsModal
          scope="textbooks"
          onClose={() => setShowAiSettingsModal(false)}
          onChanged={handleAiSettingsChanged}
        />
      )}

      {/* 新增教材六步向导 v2（admin only，org 只读不显示入口） */}
      {canWrite && showAddWizard && (
        <TextbookAddWizard
          books={books}
          aiStatusText={aiStatusText}
          aiConfigured={Boolean(aiStatus?.configured && !aiStatusError)}
          onClose={() => { setShowAddWizard(false); loadBooks(); }}
          onDone={(code) => { loadBooks(false); if (code) selectBook(code, { skipDirtyCheck: true, force: true }); }}
        />
      )}

      {/* 教材库管理 Modal */}
      {canWrite && showBooksManage && (
        <BooksManageModal
          books={books}
          onClose={() => {
            setShowBooksManage(false);
            loadBooks();
          }}
        />
      )}

      {/* 课时/单元大纲删除管理 Modal */}
      {canWrite && showDeleteModal && selectedBookCode && (
        <DeleteUnitsModal
          bookCode={selectedBookCode}
          bookName={selectedBook?.name}
          units={bookUnits}
          onDeleteSingle={handleDeleteUnit}
          onBatchDelete={handleBatchDeleteUnits}
          onClearAll={handleClearAllUnits}
          onClose={() => setShowDeleteModal(false)}
        />
      )}
    </div>
  );
}

// ============================================================
// 📖 目录大纲驱动 · 真实印刷页码精准对齐导入器
// ============================================================
// 默认大纲预设已抽至 textbooks/textbookOutlines.js，只按 code 精确匹配。

function BatchBookImportModal({ bookCode, bookName, bookSchema, onSync, onClose }) {
  const [pdfDoc, setPdfDoc] = useState(null);
  const [totalPages, setTotalPages] = useState(0);
  
  // Oxford Phonics World 及其他按 Unit 划分的教材
  const isOxfordPhonics = bookCode?.startsWith('OPW') || bookName?.toLowerCase().includes('oxford phonics');
  const isLessonStructure = !isOxfordPhonics && (bookSchema?.structure_type === 'lesson' || (!bookSchema?.structure_type && bookCode?.startsWith('WE-P')));
  const [pageOffset, setPageOffset] = useState(bookCode?.startsWith('WE') ? 0 : (isOxfordPhonics ? 0 : 2));
  const [previewThumbnail, setPreviewThumbnail] = useState(null);
  const [previewingPdfPage, setPreviewingPdfPage] = useState(bookCode?.startsWith('WE') ? 6 : (isOxfordPhonics ? 4 : 4));

  // 单元目录大纲列表 (如果匹配到内置精准大纲则优先应用)
  const presetOutline = presetOutlineForBook(bookCode);
  const [outline, setOutline] = useState(() => (presetOutline || []).map(makeOutlineItem));

  const [processing, setProcessing] = useState(false);
  const [slicingUnits, setSlicingUnits] = useState(false);
  const [extractingAi, setExtractingAi] = useState(false);
  const [previewSliceModal, setPreviewSliceModal] = useState(null);
  const [savingAll, setSavingAll] = useState(false);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [detectingToc, setDetectingToc] = useState(false);
  const [currentProcessingUnit, setCurrentProcessingUnit] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [outlineMethodTab, setOutlineMethodTab] = useState('paste'); // 'paste' | 'ai' | 'rule' | 'scan'
  // 目录页码：Oxford Phonics 在第 2-4 页，鲸鱼英语在第 6-8 页
  const [tocStartPage, setTocStartPage] = useState(bookCode?.startsWith('WE') ? 6 : 2);
  const [tocEndPage, setTocEndPage] = useState(bookCode?.startsWith('WE') ? 8 : 4);
  const [tocSampleThumb, setTocSampleThumb] = useState(null);
  const [extractionMode, setExtractionMode] = useState('deep'); // 'deep' 深度全量提取 (推荐) | 'fast' 极速概览模式
  // 批量中断/恢复：cancelRef 停在单元边界，已完成行保留，可只重试失败/取消行
  const cancelRef = useRef(false);
  const runSeqRef = useRef(0);
  const busy = slicingUnits || extractingAi || savingAll || detectingToc || loadingPdf;
  const hasUncommitted = outline.some(u => u.sliceVerified || u.extractedData);
  const requestClose = () => {
    if (busy) {
      if (!confirm('批量处理进行中，关闭将中断当前任务（已完成的行会保留在本次窗口状态中，关闭后需重新导入）。确定关闭？')) return;
      cancelRef.current = true;
      runSeqRef.current += 1;
      onClose();
      return;
    }
    if (hasUncommitted && !confirm('有已切片/已提取但尚未保存入库的结果，关闭将丢失。确定关闭？')) return;
    onClose();
  };

  const renderTocSample = async (doc, pageNum) => {
    if (!doc || pageNum < 1 || pageNum > doc.numPages) return;
    try {
      const page = await doc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 0.6 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.8));
      if (tocSampleThumb) URL.revokeObjectURL(tocSampleThumb);
      setTocSampleThumb(URL.createObjectURL(blob));
    } catch (e) {
      console.warn(e);
    }
  };

  const [ruleConfig, setRuleConfig] = useState({
    prefix: isLessonStructure ? 'Lesson' : 'Unit',
    totalCount: isLessonStructure ? 16 : 8,
    startPage: 4,
    pagesPerLesson: 4,
    includeWelcome: false
  });

  const [batchPasteText, setBatchPasteText] = useState('');
  const [batchPasteConfig, setBatchPasteConfig] = useState({
    startPage: 2,
    pagesPerLesson: 2,
    prefix: 'Story'
  });

  const handleFillPasteExample = () => {
    setBatchPasteText(
`All by Myself ... 2
Look at That! ... 4
Big and Small ... 6
The Surprise Party ... 8
A Day at the Beach ... 10`
    );
    setBatchPasteConfig(prev => ({
      ...prev,
      prefix: 'Story',
      startPage: 2,
      pagesPerLesson: 2
    }));
  };

  // 批量粘贴标题与目录快速解析大纲
  const handleApplyBatchPaste = () => {
    if (!batchPasteText || !batchPasteText.trim()) {
      showToast('请先在输入框中粘贴目录文本或标题清单！', 'error');
      return;
    }

    const rawLines = batchPasteText.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
    const lines = [];
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i].trim();
      // 如果下一行是单独的页码或页码范围（如 126 或 126-128），与上一行标题自动智能合并
      if (i < rawLines.length - 1 && /^\d+(?:\s*[-~至到]\s*\d+)?$/.test(rawLines[i + 1].trim())) {
        lines.push(line.replace(/[\s.\-_…·]+$/, '') + ' ... ' + rawLines[i + 1].trim());
        i++;
      } else {
        lines.push(line);
      }
    }
    const list = [];
    let curPage = parseInt(batchPasteConfig.startPage) || 2;
    const pCount = parseInt(batchPasteConfig.pagesPerLesson) || 2;
    const prefix = batchPasteConfig.prefix === 'None' ? '' : (batchPasteConfig.prefix || '');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^(?:table\s*of\s*contents|contents|scope|sequence|syllabus|reading)/i.test(line) && line.length < 35) continue;

      const rangeMatch = line.match(/^(.+?)[\s.\-_~至到]+(\d+)\s*[-~至到]\s*(\d+)$/);
      const singlePageMatch = !rangeMatch && line.match(/^(.+?)(?:[\s.\-_…·]{2,}|\s+)(\d+)$/);

      let title = line;
      let pFrom = curPage;
      let pTo = curPage + pCount - 1;

      if (rangeMatch) {
        title = rangeMatch[1].trim();
        pFrom = parseInt(rangeMatch[2], 10);
        pTo = parseInt(rangeMatch[3], 10);
        curPage = pTo + 1;
      } else if (singlePageMatch) {
        title = singlePageMatch[1].trim();
        pFrom = parseInt(singlePageMatch[2], 10);
        pTo = pFrom + pCount - 1;
        curPage = pTo + 1;
      } else {
        curPage += pCount;
      }

      title = title.replace(/^(?:Unit|Lesson|Story|Chapter|Part)?\s*\d+[.\s:：-]+/, '').replace(/[.\-_…·]+$/, '').trim();

      if (title) {
        const uNum = list.length + 1;
        const fullTitle = prefix ? `${prefix} ${uNum}: ${title}` : title;
        list.push({
          unit_number: uNum,
          unit_title: fullTitle,
          page_from: pFrom,
          page_to: pTo,
          selected: true,
          status: 'idle',
          vocabCount: 0,
          patternCount: 0,
          extraCount: 0,
          extractedData: null
        });
      }
    }

    for (let i = 0; i < list.length - 1; i++) {
      if (list[i + 1].page_from > list[i].page_from) {
        list[i].page_to = list[i + 1].page_from - 1;
      }
    }

    if (list.length === 0) {
      showToast('未能在粘贴的文本中解析出有效课时，请检查格式', 'error');
      return;
    }

    setOutline(list);
    setStatusMsg(`🎉 成功导入并解析了 ${list.length} 个课时大纲与页码！已更新列表，请在下方步骤三中核对或微调`);
  };

  // 按规则一键排课生成大纲
  const handleGenerateOutlineByRule = () => {
    const list = [];
    let curPage = parseInt(ruleConfig.startPage) || 1;
    const pCount = parseInt(ruleConfig.pagesPerLesson) || 4;
    const total = parseInt(ruleConfig.totalCount) || 12;

    if (ruleConfig.includeWelcome) {
      list.push({
        unit_number: 0,
        unit_title: 'Welcome / Starter',
        page_from: Math.max(1, curPage - 2),
        page_to: Math.max(1, curPage - 1),
        selected: true,
        status: 'idle',
        vocabCount: 0,
        patternCount: 0,
        extraCount: 0,
        extractedData: null
      });
    }

    for (let i = 1; i <= total; i++) {
      const pFrom = curPage;
      const pTo = curPage + pCount - 1;
      list.push({
        unit_number: i,
        unit_title: `${ruleConfig.prefix} ${i}`,
        page_from: pFrom,
        page_to: pTo,
        selected: true,
        status: 'idle',
        vocabCount: 0,
        patternCount: 0,
        extraCount: 0,
        extractedData: null
      });
      curPage = pTo + 1;
    }

    setOutline(list);
    setStatusMsg(`✅ 已按规律生成 ${list.length} 个 ${ruleConfig.prefix} 大纲，每课 ${pCount} 页，可核对或微调`);
  };

  // 1. 本地文本层极速关键词扫描与智能分页 (Unit / Lesson / Chapter / Story)
  const scanKeywordsAndPaginate = async (doc) => {
    if (!doc) return;
    setDetectingToc(true);
    setStatusMsg('🔍 正在智能扫描全书文本关键词 (Lesson / Unit / Chapter / Story / Review)...');

    try {
      const candidates = [];
      const numPages = doc.numPages;

      const WORD_NUMS = {
        one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
        eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20
      };

      const validNumPattern = '\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|[ivxlcdm]+';
      const unitRegex = new RegExp(`\\b(?:Lesson|Unit|Chapter|Story|Part)\\s*[:\\-#]?\\s*(${validNumPattern})\\b`, 'i');
      const specialRegex = new RegExp(`\\b(Welcome|Starter|Review|Phonics|Phonics\\s*Time)(?:\\s*(${validNumPattern}))?\\b`, 'i');

      for (let p = 1; p <= numPages; p++) {
        const page = await doc.getPage(p);
        const textContent = await page.getTextContent();
        const fullPageText = textContent.items.map(it => it.str).join(' ');

        const unitMatch = fullPageText.match(unitRegex);
        const specialMatch = fullPageText.match(specialRegex);

        if (unitMatch || specialMatch) {
          let identifier = '';
          let unitNumber = 0;
          let title = '';

          if (unitMatch) {
            const raw = (unitMatch[1] || '').toLowerCase();
            unitNumber = WORD_NUMS[raw] !== undefined ? WORD_NUMS[raw] : parseInt(raw, 10);
            if (isNaN(unitNumber)) continue;
            identifier = unitMatch[0];
          } else if (specialMatch) {
            const tag = specialMatch[1];
            const raw = (specialMatch[2] || '').toLowerCase();
            const num = WORD_NUMS[raw] !== undefined ? WORD_NUMS[raw] : (parseInt(raw, 10) || 0);
            if (tag.toLowerCase().includes('welcome') || tag.toLowerCase().includes('starter')) {
              unitNumber = 0;
            } else {
              unitNumber = num || (candidates.length + 1);
            }
            identifier = specialMatch[0];
          }

          // 抓取标题文本
          const idx = fullPageText.indexOf(identifier);
          if (idx !== -1) {
            const snippet = fullPageText.substring(idx + identifier.length, idx + identifier.length + 45).trim();
            const cleanTitle = snippet.split(/[\r\n.?]/)[0]?.trim();
            if (cleanTitle && cleanTitle.length > 2 && cleanTitle.length < 35) {
              title = `${identifier}: ${cleanTitle}`;
            } else {
              title = identifier;
            }
          } else {
            title = identifier;
          }

          // 防抖防重：避免同课内重复出现关键词导致频繁切分
          const lastCandidate = candidates[candidates.length - 1];
          if (!lastCandidate || (p - lastCandidate.pdfPage >= 2 && lastCandidate.unit_number !== unitNumber)) {
            candidates.push({
              unit_number: unitNumber,
              unit_title: title,
              pdfPage: p
            });
          }
        }
      }

      if (candidates.length > 0) {
        // 自动计算或建议 offset (基于第 1 课的物理页)
        const firstPdfPage = candidates[0].pdfPage;
        const suggestedOffset = Math.max(0, firstPdfPage - (candidates[0].unit_number === 0 ? 2 : 4));
        setPageOffset(suggestedOffset);

        const newOutline = candidates.map((c, i) => {
          const nextCandidate = candidates[i + 1];
          const pdfEnd = nextCandidate ? nextCandidate.pdfPage - 1 : Math.min(c.pdfPage + 5, numPages);
          
          return {
            unit_number: c.unit_number,
            unit_title: c.unit_title,
            page_from: Math.max(1, c.pdfPage - suggestedOffset),
            page_to: Math.max(1, pdfEnd - suggestedOffset),
            selected: true,
            status: 'idle',
            vocabCount: 0,
            patternCount: 0,
            extraCount: 0,
            extractedData: null
          };
        });

        setOutline(newOutline);
        setStatusMsg(`✨ 智能关键词扫描成功！已自动识别 ${newOutline.length} 个课时/单元，请核对下方大纲`);
        renderOffsetSample(doc, 2 + suggestedOffset);
      } else {
        setStatusMsg('💡 本地文本层未检测到章节标识，建议点击【🤖 AI 视觉扫描目录】或【📐 规律排课生成】');
      }
    } catch (err) {
      console.warn('Scan keywords err:', err);
      setStatusMsg('本地关键词扫描完成，已保留默认大纲');
    }
    setDetectingToc(false);
  };

  // 2. 截取用户指定页码范围的目录页，拼接成单张全景图并调用后端 AI 视觉模型深度识别
  const handleAiTocDetection = async (overrideStart, overrideEnd) => {
    if (!pdfDoc) return;
    setDetectingToc(true);

    const fromP = Math.max(1, overrideStart || parseInt(tocStartPage) || 6);
    const toP = Math.min(pdfDoc.numPages, Math.max(fromP, overrideEnd || parseInt(tocEndPage) || fromP + 2));

    setStatusMsg(`🤖 正在截取 PDF 第 ${fromP}-${toP} 页目录并合成全景图调用 AI 视觉深度解析...`);

    try {
      const pageCanvases = [];
      let tocText = '';

      for (let p = fromP; p <= toP; p++) {
        const page = await pdfDoc.getPage(p);
        try {
          const textContent = await page.getTextContent();
          const pText = textContent.items.map(it => it.str).join(' ');
          if (pText.trim()) {
            tocText += `\n--- Page ${p} ---\n` + pText;
          }
        } catch { /* 单页处理失败则跳过该页 */ }

        const viewport = page.getViewport({ scale: 1.1 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;
        pageCanvases.push(canvas);
      }

      // 将扫描到的目录页合成为 1 张双栏大图，严密遵从 NVIDIA NIM 的单图输入限制
      let singleCollageBase64 = null;
      if (pageCanvases.length > 0) {
        const cols = pageCanvases.length <= 2 ? pageCanvases.length : 2;
        const rows = Math.ceil(pageCanvases.length / cols);
        const cellW = 640;
        const cellH = Math.round((pageCanvases[0].height / pageCanvases[0].width) * cellW);

        const collageCanvas = document.createElement('canvas');
        collageCanvas.width = cellW * cols;
        collageCanvas.height = cellH * rows;
        const cCtx = collageCanvas.getContext('2d');
        cCtx.fillStyle = '#ffffff';
        cCtx.fillRect(0, 0, collageCanvas.width, collageCanvas.height);

        pageCanvases.forEach((canv, idx) => {
          const c = idx % cols;
          const r = Math.floor(idx / cols);
          cCtx.drawImage(canv, c * cellW, r * cellH, cellW, cellH);
        });

        const blob = await new Promise(res => collageCanvas.toBlob(res, 'image/jpeg', 0.72));
        singleCollageBase64 = await new Promise(res => {
          const reader = new FileReader();
          reader.onloadend = () => res(reader.result);
          reader.readAsDataURL(blob);
        });
      }

      const json = await tb.detectToc(bookCode, {
        text: tocText,
        images: singleCollageBase64 ? [singleCollageBase64] : [],
        structure_type: isOxfordPhonics ? 'unit' : (bookSchema?.structure_type || (bookCode?.startsWith('WE') ? 'lesson' : 'unit')),
        book_name: bookName,
      });

      if (json.data?.units && json.data.units.length > 0) {
        const structType = isOxfordPhonics ? 'unit' : (bookSchema?.structure_type || (json.data.units.some(x => (x.unit_title || '').toLowerCase().includes('lesson')) ? 'lesson' : 'unit'));
        const defaultPrefix = structType === 'lesson' ? 'Lesson ' : (structType === 'chapter' ? 'Chapter ' : (structType === 'story' ? 'Story ' : 'Unit '));
        const detected = json.data.units.map((u, i) => {
          let rawTitle = (u.unit_title || '').trim();
          if (structType === 'unit') {
            rawTitle = rawTitle.replace(/^Lesson\s*\d+\s*[:：.]\s*\*?Unit\s*/i, 'Unit ');
            rawTitle = rawTitle.replace(/^Lesson\s*\d+\s*[:：.]\s*/i, 'Unit ');
            rawTitle = rawTitle.replace(/^Lesson\s*$/i, `Unit ${u.unit_number || i + 1}`);
            if (rawTitle.toLowerCase().startsWith('lesson')) {
              rawTitle = rawTitle.replace(/^lesson/i, 'Unit');
            }
          }
          return {
            unit_number: u.unit_number !== undefined ? u.unit_number : i + 1,
            unit_title: rawTitle || `${defaultPrefix}${u.unit_number !== undefined ? u.unit_number : i + 1}`,
            page_from: parseInt(u.page_from) || 4,
            page_to: parseInt(u.page_to) || (parseInt(u.page_from) + 3 || 7),
            selected: true,
            status: 'idle',
            vocabCount: 0,
            patternCount: 0,
            extraCount: 0,
            extractedData: null
          };
        });

        // 核心消除重叠页：若后一课从 N 页开始，前一课必须在 N - 1 结束！
        for (let i = 0; i < detected.length - 1; i++) {
          if (detected[i + 1].page_from > detected[i].page_from) {
            detected[i].page_to = detected[i + 1].page_from - 1;
          }
        }

        // 自动计算建议 offset
        if (detected.length > 0) {
          const firstFrom = detected[0].page_from;
          // 若目录在第 5-8 页且第一课印刷页小于等于目录结束页，说明 PDF 真实物理页码与印刷页码一致 (offset = 0)
          let estOffset = 0;
          if (firstFrom > toP) {
            estOffset = Math.max(0, toP + 1 - firstFrom);
          } else {
            estOffset = 0;
          }
          setPageOffset(estOffset);
          renderOffsetSample(pdfDoc, (detected[1]?.page_from || firstFrom) + estOffset);
        }

        setOutline(detected);
        setStatusMsg(`🎉 AI 视觉目录解析成功！已提取 ${detected.length} 个课时/单元，并已自动对齐页码偏移量`);
      } else {
        const msg = json.error?.message || '未在指定目录页中识别到明确课时列表';
        showToast(`AI 目录解析提示:\n\n${msg}\n\n💡 提示：若上方已自动识别出课时大纲，可直接点击【执行切片与 AI 提取】，无需重复扫描目录！`, 'info');
      }
    } catch (err) {
      showToast('AI 目录扫描失败: ' + err.message, 'error');
    }
    setDetectingToc(false);
  };

  // 加载 PDF 文件并触发极速关键词扫描
  const handleSelectBookPdf = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoadingPdf(true);
    setStatusMsg('正在解析 PDF 文件...');
    try {
      const pdfjsLib = await import('pdfjs-dist');
      const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

      const buf = await file.arrayBuffer();
      const doc = await pdfjsLib.getDocument({ data: buf }).promise;
      // 换 PDF 重置旧切图/提取状态，防旧切图绑到新文件
      cancelRef.current = false;
      setOutline(prev => prev.map(u => ({ ...u, status: 'idle', sliceThumbs: null, sliceVerified: false, sliceCount: 0, extractedData: null, vocabCount: 0, patternCount: 0, extraCount: 0, errorMsg: '' })));
      setPdfDoc(doc);
      setTotalPages(doc.numPages);
      setStatusMsg(`PDF 加载成功！共 ${doc.numPages} 页，正在进行智能目录初筛...`);
      
      // 快速探测目录在第几页 (扫描前 15 页寻找 Contents / Table of Contents)
      let foundTocPage = 6;
      for (let p = 1; p <= Math.min(15, doc.numPages); p++) {
        try {
          const pg = await doc.getPage(p);
          const tc = await pg.getTextContent();
          const str = tc.items.map(it => it.str).join(' ');
          if (/(?:Table\s*of\s*Contents|Contents|Scope\s*&?\s*Sequence|Syllabus)/i.test(str)) {
            foundTocPage = p;
            break;
          }
        } catch { /* 单页处理失败则跳过该页 */ }
      }
      setTocStartPage(foundTocPage);
      setTocEndPage(Math.min(doc.numPages, foundTocPage + 2));
      renderTocSample(doc, foundTocPage);

      // 渲染校准对照图 (默认取 PDF 第 4 页)
      renderOffsetSample(doc, 2 + pageOffset);

      // 立即触发文本关键词初筛分页
      await scanKeywordsAndPaginate(doc);
    } catch (err) {
      if (err.message && (err.message.includes('dynamically imported module') || err.message.includes('MIME type'))) {
        if (confirm('系统刚刚部署了新版本，需要刷新浏览器以载入最新解析模块。是否立即刷新？')) {
          window.location.reload();
          return;
        }
      }
      showToast('加载整本 PDF 失败: ' + err.message, 'error');
    } finally {
      setLoadingPdf(false);
      setProcessing(false);
    }
  };

  // 渲染指定 PDF 页面的缩略图供肉眼核对
  const renderOffsetSample = async (doc, pdfPageNum) => {
    if (!doc || pdfPageNum < 1 || pdfPageNum > doc.numPages) return;
    try {
      setPreviewingPdfPage(pdfPageNum);
      const page = await doc.getPage(pdfPageNum);
      const viewport = page.getViewport({ scale: 0.8 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await new Promise(res => canvas.toBlob(res, 'image/png', 0.8));
      if (previewThumbnail) URL.revokeObjectURL(previewThumbnail);
      setPreviewThumbnail(URL.createObjectURL(blob));
    } catch (e) {
      console.error(e);
    }
  };

  // 调整偏移量
  const handleOffsetChange = (newOffset) => {
    const off = Math.max(0, newOffset);
    setPageOffset(off);
    if (pdfDoc) {
      renderOffsetSample(pdfDoc, 2 + off);
    }
  };

  // 大纲单行修改
  const updateOutlineItem = (index, field, val) => {
    setOutline(prev => {
      const list = [...prev];
      list[index] = { ...list[index], [field]: val };
      // 改页码后旧切片验证失效，须重新切片验证
      if (field === 'page_from' || field === 'page_to') {
        list[index] = { ...list[index], sliceVerified: false, sliceCount: 0, status: list[index].extractedData ? 'success' : 'idle' };
      }
      // 智能联动：如果修改了本课起始页，且前一课结束页大于等于本课起始页，则自动把前一课结束页调整为 val - 1
      if (field === 'page_from' && index > 0 && typeof val === 'number') {
        if (list[index - 1].page_to >= val) {
          list[index - 1] = { ...list[index - 1], page_to: Math.max(list[index - 1].page_from, val - 1) };
        }
      }
      return list;
    });
  };

  // 新增自定义单元
  const addOutlineUnit = () => {
    setOutline(prev => {
      const last = prev[prev.length - 1];
      const nextNum = last ? last.unit_number + 1 : 1;
      const nextFrom = last ? last.page_to + 1 : 4;
      return [...prev, {
        unit_number: nextNum,
        unit_title: `Unit ${nextNum}`,
        page_from: nextFrom,
        page_to: nextFrom + 7,
        selected: true,
        status: 'idle',
        vocabCount: 0,
        patternCount: 0,
        extraCount: 0,
        extractedData: null
      }];
    });
  };

  // 📸 步骤一：逐课切片并真校验上传（失败行标 error 继续其余，可中断/只重试未验证行）
  const handleSliceOutlineUnits = async (specificUnitIdx = null) => {
    if (!pdfDoc) return;
    const indices = specificUnitIdx !== null
      ? [specificUnitIdx]
      : outline.map((u, i) => (u.selected && !u.sliceVerified ? i : -1)).filter(i => i !== -1);
    if (indices.length === 0) {
      showToast(outline.some(u => u.selected) ? '选中单元切图均已验证入库，无需重复切片' : '请至少勾选一个需要切片的单元', 'info');
      return;
    }
    cancelRef.current = false;
    const runSeq = ++runSeqRef.current;
    setSlicingUnits(true);
    setStatusMsg('📸 正在逐课切片原图并上传校验...');
    let okCount = 0;
    let failCount = 0;
    let cancelled = false;
    try {
      for (const idx of indices) {
        if (cancelRef.current || runSeq !== runSeqRef.current) { cancelled = true; break; }
        const item = outline[idx];
        setCurrentProcessingUnit(item.unit_number);
        updateOutlineItem(idx, 'status', 'slicing');
        try {
          const rangeErr = validatePageRange(item.page_from, item.page_to, pageOffset, totalPages);
          if (rangeErr) throw new Error(rangeErr);
          const pdfStart = item.page_from + pageOffset;
          const realPdfEnd = Math.min(item.page_to + pageOffset, totalPages);
          if (realPdfEnd < pdfStart) throw new Error('页码区间超出 PDF 范围');
          setStatusMsg(`📸 正在切片 U${item.unit_number} (${item.unit_title}): 课本第 ${item.page_from}-${item.page_to} 页 (PDF 第 ${pdfStart}-${realPdfEnd} 页)...`);
          const thumbs = [];
          const slices = [];
          for (let pg = pdfStart; pg <= realPdfEnd; pg++) {
            if (cancelRef.current || runSeq !== runSeqRef.current) break;
            const bookPageNum = pg - pageOffset;
            const page = await pdfDoc.getPage(pg);
            const viewport = page.getViewport({ scale: 1.2 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            const ctx = canvas.getContext('2d');
            await page.render({ canvasContext: ctx, viewport }).promise;
            const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.85));
            if (!blob) throw new Error(`第 ${bookPageNum} 页渲染失败`);
            thumbs.push({ url: URL.createObjectURL(blob), pageNum: bookPageNum, pdfPage: pg, blob });
            const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
            const parsed = parseBase64Payload(dataUrl);
            slices.push({ page: bookPageNum, content_base64: parsed.data, content_type: parsed.mime });
          }
          if (cancelRef.current || runSeq !== runSeqRef.current) { cancelled = true; break; }
          if (slices.length === 0) throw new Error('未切出任何页面');
          // 真校验：HTTP 成功 + 后端保存张数 == 发出张数，才置 sliced
          const json = await tb.uploadUnitSlices(bookCode, item.unit_number, slices);
          verifySliceUpload(json, slices.length);
          if (runSeq !== runSeqRef.current) return;
          okCount += 1;
          setOutline(prev => {
            const list = [...prev];
            list[idx] = { ...list[idx], status: list[idx].extractedData ? 'success' : 'sliced', sliceThumbs: thumbs, sliceVerified: true, sliceCount: slices.length, errorMsg: '' };
            return list;
          });
        } catch (e) {
          failCount += 1;
          setOutline(prev => {
            const list = [...prev];
            list[idx] = { ...list[idx], status: 'error', sliceVerified: false, errorMsg: e?.message || '切片上传失败' };
            return list;
          });
          setStatusMsg(`⚠️ U${item.unit_number} 切片失败：${e?.message || '未知错误'}（其余单元继续，可单独重试此行）`);
        }
      }
      if (cancelled) {
        setStatusMsg(`⏸ 切片已中断：成功 ${okCount} 个、失败 ${failCount} 个；再次点击切片将只处理未验证行`);
      } else if (failCount > 0) {
        setStatusMsg(`⚠️ 切片完成但有失败：成功 ${okCount} 个、失败 ${failCount} 个，失败行未入库，请重试失败行`);
        showToast(`切片部分失败：${failCount} 个单元未入库`, 'error');
      } else {
        setStatusMsg(`🎉 批量切片已完成并验证入库（${okCount} 个单元）！可保存切片大纲，或继续批量 AI 提取`);
      }
    } finally {
      if (runSeq === runSeqRef.current) {
        setSlicingUnits(false);
        setCurrentProcessingUnit(null);
      }
    }
  };

  // 🤖 步骤二：批量 AI 提取（单点失败继续、空结果不覆盖旧提取、可中断/恢复）
  const handleStartAiExtraction = async (specificUnitIdx = null) => {
    if (!pdfDoc) return;
    const indices = specificUnitIdx !== null
      ? [specificUnitIdx]
      : outline.map((u, i) => (u.selected && u.status !== 'success' ? i : -1)).filter(i => i !== -1);
    if (indices.length === 0) {
      showToast('所有选中的课时已提取完毕，或未勾选课时', 'info');
      return;
    }
    cancelRef.current = false;
    const runSeq = ++runSeqRef.current;
    setExtractingAi(true);
    setStatusMsg('🤖 正在调用 AI 视觉大模型批量提取课本知识点...');
    let okCount = 0;
    let failCount = 0;
    let cancelled = false;
    try {
      for (const idx of indices) {
        if (cancelRef.current || runSeq !== runSeqRef.current) { cancelled = true; break; }
        const item = outline[idx];
        setCurrentProcessingUnit(item.unit_number);
        updateOutlineItem(idx, 'status', 'extracting');
        setStatusMsg(`🤖 AI 正在识别 U${item.unit_number} (${item.unit_title})...`);
        try {
          const rangeErr = validatePageRange(item.page_from, item.page_to, pageOffset, totalPages);
          if (rangeErr) throw new Error(rangeErr);
          const pdfStart = item.page_from + pageOffset;
          const pdfEnd = Math.min(item.page_to + pageOffset, totalPages);
          const fd = new FormData();
          let unitTextContent = '';
          for (let pg = pdfStart; pg <= pdfEnd; pg++) {
            try {
              const page = await pdfDoc.getPage(pg);
              const textObj = await page.getTextContent();
              const pageStr = textObj.items.map(it => it.str).filter(Boolean).join(' ');
              if (pageStr.trim()) unitTextContent += `\n[Page ${pg - pageOffset}]: ${pageStr}`;
            } catch { /* 单页文本提取失败则跳过该页 */ }
          }
          if (unitTextContent.trim()) fd.append('unit_text', unitTextContent.trim());
          let thumbs = item.sliceThumbs;
          if (!thumbs || thumbs.length === 0) {
            thumbs = [];
            for (let pg = pdfStart; pg <= pdfEnd; pg++) {
              const page = await pdfDoc.getPage(pg);
              const viewport = page.getViewport({ scale: 1.2 });
              const canvas = document.createElement('canvas');
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              const ctx = canvas.getContext('2d');
              await page.render({ canvasContext: ctx, viewport }).promise;
              const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.82));
              if (!blob) throw new Error(`第 ${pg - pageOffset} 页渲染失败`);
              thumbs.push({ url: URL.createObjectURL(blob), pageNum: pg - pageOffset, pdfPage: pg, blob });
            }
          }
          if (thumbs.length === 0) throw new Error('无可用切图');
          if (extractionMode === 'deep') {
            for (const t of thumbs) {
              let b = t.blob;
              if (!b && t.url) {
                const fetched = await fetch(t.url);
                if (!fetched.ok) throw new Error('切图读取失败');
                b = await fetched.blob();
              }
              if (b) fd.append('images', b, `page-${String(t.pageNum).padStart(2, '0')}.jpg`);
            }
          } else {
            const loadedImgs = await Promise.all(thumbs.map(t => new Promise((res, rej) => {
              const img = new Image();
              img.onload = () => res(img);
              img.onerror = rej;
              img.src = t.url;
            })));
            const cols = loadedImgs.length <= 2 ? loadedImgs.length : (loadedImgs.length <= 4 ? 2 : 4);
            const rows = Math.ceil(loadedImgs.length / cols);
            const singleW = 800;
            const singleH = (loadedImgs[0].naturalHeight / loadedImgs[0].naturalWidth) * singleW;
            const collageCanvas = document.createElement('canvas');
            collageCanvas.width = singleW * cols;
            collageCanvas.height = singleH * rows;
            const cCtx = collageCanvas.getContext('2d');
            cCtx.fillStyle = '#ffffff';
            cCtx.fillRect(0, 0, collageCanvas.width, collageCanvas.height);
            loadedImgs.forEach((img, i) => {
              cCtx.drawImage(img, (i % cols) * singleW, Math.floor(i / cols) * singleH, singleW, singleH);
            });
            const collageBlob = await new Promise(res => collageCanvas.toBlob(res, 'image/jpeg', 0.85));
            if (!collageBlob) throw new Error('拼图生成失败');
            fd.append('ai_vision', collageBlob, 'ai_vision.jpg');
          }
          if (bookSchema) fd.append('content_schema', JSON.stringify(bookSchema));
          const json = await tb.previewUnit(bookCode, item.unit_number, fd);
          if (runSeq !== runSeqRef.current) return;
          const d = json.data;
          if (!d || isEmptyContent(d)) throw new Error('AI 未提取到知识点（空结果不覆盖旧数据）');
          const c = contentCounts(d);
          okCount += 1;
          setOutline(prev => {
            const list = [...prev];
            list[idx] = {
              ...list[idx],
              status: 'success',
              errorMsg: '',
              vocabCount: c.vocab,
              patternCount: c.patterns,
              extraCount: c.extra,
              extractedData: {
                unit_number: item.unit_number,
                unit_title: d.unit_title || item.unit_title,
                page_from: item.page_from,
                page_to: item.page_to,
                ...normalizeContentLists(d),
                extra_content: d.extra_content || {}
              }
            };
            return list;
          });
        } catch (e) {
          // 单点失败只标此行、保留旧 extractedData，其余继续
          failCount += 1;
          setOutline(prev => {
            const list = [...prev];
            list[idx] = { ...list[idx], status: 'error', errorMsg: e?.message || '提取失败' };
            return list;
          });
          setStatusMsg(`⚠️ Unit ${item.unit_number} 提取失败：${e?.message || '未知错误'}（其余继续，可重试此行）`);
        }
      }
      if (cancelled) setStatusMsg(`⏸ AI 提取已中断：成功 ${okCount} 个、失败 ${failCount} 个；再次点击将只处理未成功行`);
      else if (failCount > 0) {
        setStatusMsg(`⚠️ AI 提取完成但有失败：成功 ${okCount} 个、失败 ${failCount} 个，请重试失败行后保存`);
        showToast(`AI 提取部分失败：${failCount} 个单元`, 'error');
      } else setStatusMsg(`🎉 AI 提取完毕（${okCount} 个单元）！请核对各单元数据并点击下方【全部保存入库】`);
    } finally {
      if (runSeq === runSeqRef.current) {
        setExtractingAi(false);
        setCurrentProcessingUnit(null);
      }
    }
  };

  // 全部保存入库：空内容覆盖先确认、写入数真校验、不谎报切片已入库
  const handleCommitAll = async (shouldClose = false) => {
    const seenUnitNums = new Set();
    const readyUnits = [];
    const emptyUnits = [];
    const unverifiedSliceUnits = [];
    outline
      .filter(u => u.selected && (u.status === 'success' || u.status === 'sliced' || u.sliceVerified || u.extractedData))
      .forEach(u => {
        const uNum = parseInt(u.unit_number, 10);
        if (Number.isNaN(uNum) || seenUnitNums.has(uNum)) return;
        seenUnitNums.add(uNum);
        const pFrom = parseInt(u.page_from, 10) || 1;
        const pTo = parseInt(u.page_to, 10) || pFrom;
        const pOffset = parseInt(pageOffset, 10) || 0;
        const data = u.extractedData || { vocab: [], patterns: [], grammar: [], extra_content: {} };
        if (isEmptyContent(data)) emptyUnits.push(uNum);
        if (!u.sliceVerified) unverifiedSliceUnits.push(uNum);
        readyUnits.push({
          unit_number: uNum,
          unit_title: u.unit_title || data.unit_title || `Unit ${uNum}`,
          page_from: pFrom,
          page_to: pTo,
          page_offset: pOffset,
          ...normalizeContentLists(data),
          extra_content: {
            ...(data.extra_content || {}),
            page_from: pFrom,
            page_to: pTo,
            page_offset: pOffset,
            page_count: u.sliceCount || u.sliceThumbs?.length || (pTo - pFrom + 1)
          }
        });
      });
    if (readyUnits.length === 0) {
      showToast('请先勾选并完成【📸 步骤一：批量切片】（验证入库）或 AI 提取后再保存', 'error');
      return;
    }
    // 纯切片/空知识点 commit 可能清零已录入内容，必须显式确认
    if (emptyUnits.length > 0) {
      const ok = confirm(
        `以下 ${emptyUnits.length} 个单元没有知识点内容（U${emptyUnits.join('、U')}），保存将以空词汇/句型/语法覆盖这些单元已录入的内容。\n\n确定继续保存？取消则不保存，可先做 AI 提取或取消勾选这些单元。`
      );
      if (!ok) return;
    }
    if (unverifiedSliceUnits.length > 0) {
      const ok = confirm(
        `以下 ${unverifiedSliceUnits.length} 个单元的切图尚未验证入库（U${unverifiedSliceUnits.join('、U')}），本次保存只写大纲/知识点，不代表切图已入库。\n\n确定继续？`
      );
      if (!ok) return;
    }
    setSavingAll(true);
    try {
      const json = await tb.commitUnits(bookCode, readyUnits);
      const written = verifyCommit(json, readyUnits.length);
      onSync?.();
      const hasAi = readyUnits.some(u => !isEmptyContent(u));
      const sliceNote = unverifiedSliceUnits.length > 0 ? '（未验证切图的单元不含切图入库）' : '（含已验证切图）';
      if (shouldClose) {
        showToast(`🎉 已将 ${written} 个课时的大纲${hasAi ? '与知识点' : ''}保存入库${sliceNote}`, 'success');
        onClose();
      } else if (!hasAi) {
        setStatusMsg(`✅ 大纲已保存入库（${written} 个课时）${sliceNote}，可继续批量 AI 提取`);
        if (confirm(`🎉 已成功将 ${written} 个课时的大纲保存入库${sliceNote}！\n\n是否立即开始【🤖 步骤二：批量 AI 知识点提取】？`)) {
          handleStartAiExtraction(null);
        }
      } else {
        setStatusMsg(`✅ 已保存入库（${written} 个课时，含 AI 知识点）${sliceNote}`);
        showToast(`🎉 已成功将 ${written} 个课时的最新数据（含 AI 知识点）保存入库${sliceNote}，窗口已保留。`, 'success');
      }
    } catch (e) {
      showToast('保存失败: ' + e.message, 'error');
      setStatusMsg('⚠️ 保存失败：' + e.message);
    } finally {
      setSavingAll(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <Card className="w-full max-w-5xl shadow-2xl border-0 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <CardHeader className="bg-white border-b border-gray-100 flex items-center justify-between py-4 px-6 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-primary-100 rounded-xl flex items-center justify-center text-primary-700 font-bold shadow-inner border border-primary-200">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900 leading-tight">
                整本 PDF 批量导入 — {bookName} ({bookCode})
              </h2>
              <p className="text-xs text-gray-500 mt-1 font-medium">AI 关键词识别 · 智能自动分页 · 批量知识点提取</p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={requestClose} className="w-8 h-8 p-0 rounded-full bg-gray-50 hover:bg-gray-100" aria-label="关闭批量导入">
            <X className="w-5 h-5 text-gray-500" />
          </Button>
        </CardHeader>

        {/* Modal Body */}
        <div className="p-3 sm:p-6 overflow-y-auto space-y-6 flex-1 bg-gray-50/50">
          {/* 1. 上传整本 PDF */}
          {!pdfDoc ? (
            <div className="border-2 border-dashed border-primary-200 rounded-2xl p-12 text-center bg-white hover:border-primary-400 hover:bg-primary-50/50 transition-all cursor-pointer">
              <Upload className="w-12 h-12 text-primary-300 mx-auto mb-4" />
              <div className="text-lg font-bold text-gray-900 mb-2">选择《{bookName}》原版整本 PDF 文件</div>
              <p className="text-sm text-gray-500 mb-6 max-w-md mx-auto">系统将自动扫描 Unit/Lesson 关键词推导课本起止页码，免去手动算页码的繁琐步骤！</p>
              <label className="inline-flex items-center gap-2 px-6 py-3 bg-primary-600 text-white text-sm font-bold rounded-xl hover:bg-primary-700 cursor-pointer shadow-md hover:shadow-lg transition-all">
                <FileText className="w-4 h-4" />
                <span>浏览本地整本 PDF</span>
                <input type="file" accept="application/pdf" onChange={handleSelectBookPdf} className="hidden" />
              </label>
            </div>
          ) : (
            <div className="space-y-6">
              {/* 步骤 1：页码偏移量校准器 (Offset) */}
              <div className="p-5 bg-white border border-gray-200 rounded-2xl shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-primary-100 text-primary-700 font-bold flex items-center justify-center text-sm shrink-0">
                      1
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                        步骤一：页码偏移量校准 (Offset)
                        <Badge variant="primary" className="text-xs">当前偏移: +{pageOffset}</Badge>
                      </h4>
                      <p className="text-xs text-gray-500">原版教材前面通常有封面/目录，导致课本印刷页码与 PDF 实际页码存在差额</p>
                    </div>
                  </div>
                  <div className="text-xs bg-primary-50 text-primary-800 px-3 py-1.5 rounded-lg border border-primary-200 font-medium">
                    计算公式：<b>PDF 真实页码 = 课本印刷页码 + {pageOffset}</b>
                  </div>
                </div>

                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-gray-50/80 p-4 rounded-xl border border-gray-200">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="text-xs font-bold text-gray-700">调节偏移数值：</div>
                    <div className="flex items-center border border-gray-300 rounded-xl bg-white overflow-hidden shadow-sm">
                      <button
                        type="button"
                        onClick={() => handleOffsetChange(pageOffset - 1)}
                        className="px-3.5 py-1.5 text-sm text-gray-700 hover:bg-gray-100 font-bold border-r border-gray-200 transition-colors"
                        title="偏移量 -1"
                      >
                        -1
                      </button>
                      <input
                        type="number"
                        min="0"
                        max="50"
                        value={pageOffset}
                        onChange={e => handleOffsetChange(parseInt(e.target.value) || 0)}
                        className="w-16 px-2 py-1 text-sm font-bold text-primary-700 text-center border-none focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleOffsetChange(pageOffset + 1)}
                        className="px-3.5 py-1.5 text-sm text-gray-700 hover:bg-gray-100 font-bold border-l border-gray-200 transition-colors"
                        title="偏移量 +1"
                      >
                        +1
                      </button>
                    </div>

                    {/* 快捷推荐预设 */}
                    <div className="flex items-center gap-1.5 text-xs text-gray-500">
                      <span>常见预设：</span>
                      {[0, 2, 4, 6].map(val => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => handleOffsetChange(val)}
                          className={`px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${
                            pageOffset === val
                              ? 'bg-primary-600 text-white border-primary-600 font-bold shadow-xs'
                              : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                          }`}
                        >
                          +{val}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 缩略图肉眼核对 */}
                  {previewThumbnail && (
                    <div className="flex items-center gap-3 bg-white p-2.5 rounded-xl border border-gray-200 shadow-sm shrink-0">
                      <img src={previewThumbnail} alt="Preview" className="h-14 w-auto object-contain rounded border border-gray-200 shadow-sm bg-white" />
                      <div className="text-xs text-gray-600 text-left">
                        <div className="font-bold text-gray-800">PDF 第 <span className="text-primary-700 font-mono text-sm">{previewingPdfPage}</span> 页采样</div>
                        <div className="text-[11px] text-gray-500">（对应课本印刷第 2 页，核验是否对齐）</div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* 步骤 2：生成课时大纲与标题 (Tab 标签页切换，单选互斥，绝不折叠隐藏) */}
              <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 font-bold flex items-center justify-center text-sm shrink-0">
                      2
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                        步骤二：录入课时大纲与标题（请选择生成方式）
                      </h4>
                      <p className="text-xs text-gray-500">推荐直接批量粘贴目录文本，1 秒搞定全部课时真实标题与起止页码</p>
                    </div>
                  </div>
                  <Badge variant="outline" className="text-xs font-semibold text-gray-700 bg-gray-50">
                    当前已载入 <span className="text-primary-700 font-bold mx-1">{outline.length}</span> 个课时
                  </Badge>
                </div>

                {/* Tab 切换栏 */}
                <div className="flex flex-wrap items-center gap-2 p-1.5 bg-gray-100/80 rounded-xl border border-gray-200">
                  <button
                    type="button"
                    onClick={() => setOutlineMethodTab('paste')}
                    className={`flex-1 min-w-[160px] py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${
                      outlineMethodTab === 'paste'
                        ? 'bg-white text-emerald-800 shadow-sm border border-emerald-300 ring-2 ring-emerald-500/20'
                        : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200/50'
                    }`}
                  >
                    <FileText className="w-4 h-4 text-emerald-600" />
                    <span>📝 批量粘贴目录（强烈推荐）</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOutlineMethodTab('ai')}
                    className={`flex-1 min-w-[160px] py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${
                      outlineMethodTab === 'ai'
                        ? 'bg-white text-blue-800 shadow-sm border border-blue-300 ring-2 ring-blue-500/20'
                        : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200/50'
                    }`}
                  >
                    <Sparkles className="w-4 h-4 text-blue-600" />
                    <span>🤖 AI 视觉扫描目录页</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOutlineMethodTab('rule')}
                    className={`flex-1 min-w-[140px] py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${
                      outlineMethodTab === 'rule'
                        ? 'bg-white text-amber-800 shadow-sm border border-amber-300 ring-2 ring-amber-500/20'
                        : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200/50'
                    }`}
                  >
                    <Layers className="w-4 h-4 text-amber-600" />
                    <span>📐 快速规律排课生成</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOutlineMethodTab('scan')}
                    className={`flex-1 min-w-[140px] py-2 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${
                      outlineMethodTab === 'scan'
                        ? 'bg-white text-purple-800 shadow-sm border border-purple-300 ring-2 ring-purple-500/20'
                        : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200/50'
                    }`}
                  >
                    <RefreshCw className="w-4 h-4 text-purple-600" />
                    <span>⚡ 文本层关键词扫描</span>
                  </button>
                </div>

                {/* Tab 内容区 - 1: 批量粘贴 */}
                {outlineMethodTab === 'paste' && (
                  <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-bold text-emerald-950 flex items-center gap-2">
                        <span>📋 在下方文本框中粘贴目录或标题清单：</span>
                        <span className="text-[11px] font-normal text-emerald-800">（支持带页码的目录行，也支持纯课文标题）</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleFillPasteExample}
                          className="px-2.5 py-1 text-xs font-semibold bg-white text-emerald-700 hover:bg-emerald-100 border border-emerald-300 rounded-lg transition-colors shadow-xs"
                        >
                          📋 填入示例格式
                        </button>
                        {batchPasteText && (
                          <button
                            type="button"
                            onClick={() => setBatchPasteText('')}
                            className="px-2.5 py-1 text-xs font-semibold bg-white text-gray-600 hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors"
                          >
                            🗑️ 清空
                          </button>
                        )}
                      </div>
                    </div>

                    <textarea
                      rows={6}
                      value={batchPasteText}
                      onChange={e => setBatchPasteText(e.target.value)}
                      placeholder={`可以直接在 PDF 目录页框选复制文字粘贴到此处！两种格式都支持：

格式 A（带页码，系统自动读取真实起止页）：
All by Myself ... 2
Look at That! ... 4
Big and Small ... 6

格式 B（纯课文标题，系统按每课页数自动推算起止页）：
All by Myself
Look at That!
Big and Small`}
                      className="w-full px-3.5 py-2.5 text-xs font-mono bg-white border-2 border-emerald-300 rounded-xl focus:ring-2 focus:ring-emerald-500 focus:outline-none leading-relaxed text-gray-800 placeholder-gray-400 shadow-inner"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end bg-white p-3.5 rounded-xl border border-emerald-200 shadow-sm">
                      <div>
                        <label className="block text-xs font-bold text-gray-700 mb-1">课时前缀设置</label>
                        <select
                          value={batchPasteConfig.prefix}
                          onChange={e => setBatchPasteConfig({ ...batchPasteConfig, prefix: e.target.value })}
                          className="w-full px-3 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-emerald-500 font-medium"
                        >
                          <option value="Story">Story (故事)</option>
                          <option value="Lesson">Lesson (课时)</option>
                          <option value="Unit">Unit (单元)</option>
                          <option value="Chapter">Chapter (章节)</option>
                          <option value="None">无前缀（仅保留纯标题）</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-700 mb-1">首课起始印刷页</label>
                        <input
                          type="number"
                          min="1"
                          value={batchPasteConfig.startPage}
                          onChange={e => setBatchPasteConfig({ ...batchPasteConfig, startPage: parseInt(e.target.value) || 1 })}
                          className="w-full px-3 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-emerald-500 font-medium"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-gray-700 mb-1">每课页数 <span className="text-[11px] font-normal text-gray-500">(纯标题时生效)</span></label>
                        <input
                          type="number"
                          min="1"
                          max="20"
                          value={batchPasteConfig.pagesPerLesson}
                          onChange={e => setBatchPasteConfig({ ...batchPasteConfig, pagesPerLesson: parseInt(e.target.value) || 1 })}
                          className="w-full px-3 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-emerald-500 font-medium"
                        />
                      </div>

                      <div>
                        <Button
                          variant="primary"
                          size="sm"
                          type="button"
                          onClick={handleApplyBatchPaste}
                          className="w-full h-9 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-md hover:shadow-lg transition-all"
                        >
                          🚀 一键解析并生成大纲
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Tab 内容区 - 2: AI 视觉扫描 */}
                {outlineMethodTab === 'ai' && (
                  <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl space-y-3">
                    <div className="text-xs font-bold text-blue-900 flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-blue-600" />
                      AI 视觉扫描目录配置（请指定课本目录页在 PDF 中的真实页码）
                    </div>

                    <div className="flex flex-wrap items-center gap-4 bg-white p-3.5 rounded-xl border border-blue-100 shadow-sm">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-gray-700">PDF 目录所在页：第</span>
                        <input
                          type="number"
                          min="1"
                          max={totalPages || 200}
                          value={tocStartPage}
                          onChange={e => {
                            const p = parseInt(e.target.value) || 1;
                            setTocStartPage(p);
                            if (pdfDoc) renderTocSample(pdfDoc, p);
                          }}
                          className="w-16 px-2.5 py-1 text-sm border-2 border-blue-300 rounded-lg font-bold text-center text-blue-800 bg-blue-50/30 focus:ring-2 focus:ring-blue-500"
                        />
                        <span className="text-xs text-gray-500 font-bold">页 至 第</span>
                        <input
                          type="number"
                          min={tocStartPage}
                          max={totalPages || 200}
                          value={tocEndPage}
                          onChange={e => setTocEndPage(parseInt(e.target.value) || tocStartPage)}
                          className="w-16 px-2.5 py-1 text-sm border-2 border-blue-300 rounded-lg font-bold text-center text-blue-800 bg-blue-50/30 focus:ring-2 focus:ring-blue-500"
                        />
                        <span className="text-xs text-gray-700 font-bold">页</span>
                      </div>

                      {/* 目录页实时缩略图 */}
                      {tocSampleThumb && (
                        <div className="flex items-center gap-2 bg-gray-50 px-2.5 py-1 rounded-lg border border-gray-200">
                          <img src={tocSampleThumb} alt="TOC preview" className="h-10 w-auto object-contain rounded border border-gray-200 shadow-sm bg-white" />
                          <span className="text-[11px] text-gray-600 font-medium">第 {tocStartPage} 页采样确认</span>
                        </div>
                      )}

                      <div className="flex items-center gap-2 ml-auto">
                        <Button
                          variant="primary"
                          size="sm"
                          type="button"
                          onClick={() => handleAiTocDetection(tocStartPage, tocEndPage)}
                          disabled={detectingToc || processing}
                          className="h-9 text-xs bg-blue-600 hover:bg-blue-700 text-white font-bold shadow-md"
                        >
                          {detectingToc ? <Loader className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 mr-1.5" />}
                          {detectingToc ? '正在调用 AI 解析中...' : `🚀 确认扫描第 ${tocStartPage} - ${tocEndPage} 页并生成大纲`}
                        </Button>
                      </div>
                    </div>

                    <p className="text-[11px] text-blue-800 leading-relaxed">
                      💡 <b>提示</b>：大部分教材前几页为封面、说明或版权页，目录通常在 <b>第 4~8 页</b>。调整页码时缩略图会实时更新，确认是目录页后点击右侧按钮，AI 将提取课时标题与起止页。
                    </p>
                  </div>
                )}

                {/* Tab 内容区 - 3: 规律排课 */}
                {outlineMethodTab === 'rule' && (
                  <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-xl space-y-3">
                    <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-amber-600" />
                      快速规律排课生成器 (按固定页数与课时数批量生成大纲)
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end bg-white p-3.5 rounded-xl border border-amber-100 shadow-sm">
                      <div>
                        <label className="block text-[11px] font-bold text-gray-700 mb-1">课时前缀</label>
                        <select
                          value={ruleConfig.prefix}
                          onChange={e => setRuleConfig({ ...ruleConfig, prefix: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-amber-500 font-medium"
                        >
                          <option value="Lesson">Lesson (课时)</option>
                          <option value="Unit">Unit (单元)</option>
                          <option value="Chapter">Chapter (章节)</option>
                          <option value="Story">Story (故事)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-gray-700 mb-1">课时总数</label>
                        <input
                          type="number"
                          min="1"
                          max="60"
                          value={ruleConfig.totalCount}
                          onChange={e => setRuleConfig({ ...ruleConfig, totalCount: parseInt(e.target.value) || 1 })}
                          className="w-full px-2.5 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-amber-500 font-medium"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-gray-700 mb-1">首课印刷起始页</label>
                        <input
                          type="number"
                          min="1"
                          value={ruleConfig.startPage}
                          onChange={e => setRuleConfig({ ...ruleConfig, startPage: parseInt(e.target.value) || 1 })}
                          className="w-full px-2.5 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-amber-500 font-medium"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-gray-700 mb-1">每课包含页数</label>
                        <input
                          type="number"
                          min="1"
                          max="20"
                          value={ruleConfig.pagesPerLesson}
                          onChange={e => setRuleConfig({ ...ruleConfig, pagesPerLesson: parseInt(e.target.value) || 1 })}
                          className="w-full px-2.5 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:ring-2 focus:ring-amber-500 font-medium"
                        />
                      </div>

                      <div>
                        <Button
                          variant="primary"
                          size="sm"
                          type="button"
                          onClick={handleGenerateOutlineByRule}
                          className="w-full h-8 text-xs bg-amber-600 hover:bg-amber-700 text-white font-bold shadow-sm"
                        >
                          ⚡ 立即生成大纲
                        </Button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ruleConfig.includeWelcome}
                          onChange={e => setRuleConfig({ ...ruleConfig, includeWelcome: e.target.checked })}
                          className="rounded text-amber-600 focus:ring-amber-500 w-3.5 h-3.5"
                        />
                        包含 Starter / Welcome 预备课
                      </label>
                      <span className="text-[11px] text-gray-400">（生成后可在下方步骤三列表中自由增删或修改）</span>
                    </div>
                  </div>
                )}

                {/* Tab 内容区 - 4: 关键词扫描 */}
                {outlineMethodTab === 'scan' && (
                  <div className="p-4 bg-purple-50/70 border border-purple-200 rounded-xl space-y-3">
                    <div className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                      <RefreshCw className="w-4 h-4 text-purple-600" />
                      通过 PDF 文本层关键词自动初筛划分
                    </div>
                    <p className="text-xs text-purple-800 leading-relaxed">
                      系统会扫描整本 PDF 的文本图层，寻找“Unit / Lesson / Story / Review”等标识词，自动按标题出现位置推导每个课时的起止页码。
                    </p>
                    <div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => scanKeywordsAndPaginate(pdfDoc)}
                        disabled={detectingToc || processing || loadingPdf}
                        className="h-9 text-xs bg-purple-600 hover:bg-purple-700 text-white font-bold border-purple-600 shadow-sm"
                      >
                        {detectingToc ? <Loader className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1.5" />}
                        ⚡ 立即重新扫描 PDF 关键词并划分大纲
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              {/* 步骤 3：课时大纲核对与批量切片 */}
              <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-700 font-bold flex items-center justify-center text-sm shrink-0">
                      3
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                        步骤三：核对课时大纲与批量切片
                        <Button
                          variant="ghost" size="sm"
                          onClick={() => {
                            const allSelected = outline.every(u => u.selected);
                            setOutline(prev => prev.map(u => ({ ...u, selected: !allSelected })));
                          }}
                          className="h-6 text-xs text-primary-600 hover:bg-primary-50 px-2 py-0"
                        >
                          {outline.every(u => u.selected) ? '取消全选' : '全选'}
                        </Button>
                      </h4>
                      <p className="text-xs text-gray-500">点击下方表格中的标题或页码可直接微调；核对无误后点击右侧按钮进行批量切片与入库</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={addOutlineUnit} disabled={processing || slicingUnits || extractingAi || loadingPdf}>
                      <Plus className="w-4 h-4 mr-1" /> 添加课时
                    </Button>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleSliceOutlineUnits(null)}
                      disabled={processing || slicingUnits || extractingAi || loadingPdf}
                      className="bg-amber-500 hover:bg-amber-600 text-white font-bold shadow-sm border-amber-500"
                      title="仅从 PDF 极速切出页面并生成原图预览，不调用大模型，几秒钟即可完成并核对切图！"
                    >
                      {slicingUnits ? <Loader className="w-4 h-4 mr-1.5 animate-spin" /> : <Camera className="w-4 h-4 mr-1.5" />}
                      {slicingUnits ? '切片处理中...' : '📸 步骤一：极速批量切片'}
                    </Button>
                    {(slicingUnits || extractingAi) && (
                      <Button variant="outline" size="sm" onClick={() => { cancelRef.current = true; setStatusMsg('⏸ 正在中断，当前单元结束后停止；已完成行保留，可恢复继续'); }}
                        className="border-red-300 text-red-700 hover:bg-red-50 font-bold">
                        ⏸ 中断批量处理
                      </Button>
                    )}

                    {/* 切片后可直接保存大纲与切图 (保留窗口) */}
                    {outline.some(u => u.sliceVerified || u.extractedData) && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleCommitAll(false)}
                        disabled={savingAll || slicingUnits || extractingAi || loadingPdf}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm border-emerald-600"
                        title="切片完成后直接将课时大纲与切片原图存入系统，保留当前窗口以便继续进行 AI 知识点提取"
                      >
                        {savingAll ? <Loader className="w-4 h-4 mr-1.5 animate-spin" /> : <Save className="w-4 h-4 mr-1.5" />}
                        {savingAll ? '正在保存...' : '💾 保存切片大纲 (保留窗口)'}
                      </Button>
                    )}

                    {/* 提取深度模式切换 */}
                    <div className="inline-flex items-center bg-gray-100 p-0.5 rounded-xl border border-gray-200 text-xs shadow-inner">
                      <button
                        type="button"
                        onClick={() => setExtractionMode('deep')}
                        className={`px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1 ${
                          extractionMode === 'deep'
                            ? 'bg-white text-primary-700 shadow-sm'
                            : 'text-gray-500 hover:text-gray-800'
                        }`}
                        title="逐页深度分析多课时切片，词汇最全（15~25+词汇），与单元提取质量 100% 对齐"
                      >
                        <span>🔍 深度全量提取</span>
                        <span className="text-[10px] bg-primary-100 text-primary-700 px-1 rounded">推荐</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExtractionMode('fast')}
                        className={`px-2.5 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1 ${
                          extractionMode === 'fast'
                            ? 'bg-white text-amber-800 shadow-sm'
                            : 'text-gray-500 hover:text-gray-800'
                        }`}
                        title="拼合全景图单次快速粗筛，适合快速出大纲"
                      >
                        <span>⚡ 极速概览</span>
                      </button>
                    </div>

                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => handleStartAiExtraction(null)}
                      disabled={processing || slicingUnits || extractingAi || loadingPdf}
                      className="bg-primary-600 hover:bg-primary-700 text-white font-bold shadow-sm"
                      title={extractionMode === 'deep' ? '多课时高清切片逐页扫描并聚合，词汇句型最全' : '九宫格拼图单次快速提取'}
                    >
                      {extractingAi ? <Loader className="w-4 h-4 mr-1.5 animate-spin" /> : <Sparkles className="w-4 h-4 mr-1.5" />}
                      {extractingAi ? 'AI 正在批量识别...' : extractionMode === 'deep' ? '🤖 步骤二：批量 AI 深度全量提取' : '🤖 步骤二：批量 AI 极速提取'}
                    </Button>
                  </div>
                </div>

                {/* 默认大纲只按本册 code 精确匹配，不套别册预设 */}
                <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200">
                  <span className="font-bold text-gray-700 shrink-0">📚 本册标准大纲预设:</span>
                  {presetOutline ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setOutline(presetOutline.map(makeOutlineItem));
                        setStatusMsg(`已载入 ${bookCode} 精确匹配的标准大纲（${presetOutline.length} 项），请核对页码`);
                      }}
                      className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg font-bold transition-colors shadow-sm disabled:opacity-50"
                    >
                      ✨ 载入 {bookCode} 标准大纲（{presetOutline.length} 项）
                    </button>
                  ) : (
                    <span className="font-medium text-amber-700">《{bookName}》({bookCode}) 无内置预设，不套用其他教材大纲；请用上方粘贴目录 / 规则生成 / AI 扫描目录产生大纲。</span>
                  )}
                </div>

                {statusMsg && (
                  <div className="text-sm text-primary-800 bg-primary-50 border border-primary-100 p-3 rounded-xl font-medium flex items-center gap-2">
                    {(processing || slicingUnits || extractingAi || detectingToc) && <Loader className="w-4 h-4 animate-spin shrink-0" />}
                    {statusMsg}
                  </div>
                )}

                {outline.length === 0 && (
                  <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
                    本册无内置大纲预设且尚未生成大纲：请用上方「粘贴目录 / 规则生成 / AI 扫描目录 / 关键词扫描」产生大纲后再切片。
                  </div>
                )}
                {/* 大纲表格 */}
                <div className="border border-gray-200 rounded-xl overflow-x-auto bg-white shadow-sm">
                  <table className="w-full text-sm text-left min-w-[860px]">
                    <thead className="bg-gray-50 border-b border-gray-200 text-gray-600 font-bold text-xs">
                      <tr>
                        <th className="px-3 py-3 w-10 text-center">选</th>
                        <th className="px-3 py-3 w-14 text-center">课时</th>
                        <th className="px-3 py-3 min-w-[220px]">单元/课时标题</th>
                        <th className="px-3 py-3 w-36 text-center">印刷页码</th>
                        <th className="px-3 py-3 w-28 text-center">对应 PDF</th>
                        <th className="px-3 py-3 w-36 text-center">📸 切片原图</th>
                        <th className="px-3 py-3 min-w-[200px] text-center">🤖 知识点提取结果</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {(() => {
                        const isLessonMode = !isOxfordPhonics && (bookSchema?.structure_type === 'lesson' || (!bookSchema?.structure_type && outline.some(it => (it.unit_title || '').toLowerCase().includes('lesson'))));
                        return outline.map((u, idx) => {
                          const pdfFrom = u.page_from + pageOffset;
                          const pdfTo = u.page_to + pageOffset;
                          const pageCount = Math.max(1, u.page_to - u.page_from + 1);
                          const isProcessingThis = currentProcessingUnit === u.unit_number;

                          return (
                            <tr key={idx} className={`${isProcessingThis ? 'bg-primary-50/50' : 'hover:bg-gray-50'} transition-colors`}>
                              <td className="px-3 py-2.5 text-center">
                                <input
                                  type="checkbox"
                                  checked={u.selected}
                                  disabled={busy}
                                  onChange={e => updateOutlineItem(idx, 'selected', e.target.checked)}
                                  className="rounded text-primary-600 focus:ring-primary-500 w-4 h-4 cursor-pointer"
                                />
                              </td>
                              <td className="px-3 py-2.5 font-bold text-gray-900 text-center">
                                {u.unit_number === 0 ? 'Intro' : isLessonMode ? `L${u.unit_number}` : `U${u.unit_number}`}
                              </td>
                              <td className="px-3 py-2.5">
                                <input
                                  type="text"
                                  value={u.unit_title}
                                  disabled={busy}
                                  onChange={e => updateOutlineItem(idx, 'unit_title', e.target.value)}
                                  className="w-full px-3 py-1.5 border border-gray-200 rounded-lg text-sm bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none transition-shadow"
                                />
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex items-center justify-center gap-1.5">
                                  <input
                                    type="number"
                                    value={u.page_from}
                                    disabled={busy}
                                    onChange={e => updateOutlineItem(idx, 'page_from', parseInt(e.target.value) || 0)}
                                    className="w-14 px-2 py-1.5 border border-gray-200 rounded-lg text-sm text-center focus:ring-2 focus:ring-primary-500 focus:outline-none"
                                  />
                                  <span className="text-gray-400">-</span>
                                  <input
                                    type="number"
                                    value={u.page_to}
                                    disabled={busy}
                                    onChange={e => updateOutlineItem(idx, 'page_to', parseInt(e.target.value) || 0)}
                                    className="w-14 px-2 py-1.5 border border-gray-200 rounded-lg text-sm text-center focus:ring-2 focus:ring-primary-500 focus:outline-none"
                                  />
                                  <span className="text-[11px] text-gray-400 font-mono">({pageCount}P)</span>
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-gray-500 font-bold text-center bg-gray-50/50 whitespace-nowrap text-xs">
                                第 {pdfFrom} - {pdfTo} 页
                              </td>

                              {/* 📸 切片原图 */}
                              <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                {u.status === 'slicing' ? (
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs font-medium animate-pulse whitespace-nowrap">
                                    📸 切片中...
                                  </span>
                                ) : u.sliceThumbs && u.sliceThumbs.length > 0 ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setPreviewSliceModal({
                                      title: `${u.unit_title} (印刷第 ${u.page_from}-${u.page_to} 页 / PDF 第 ${pdfFrom}-${pdfTo} 页)`,
                                      thumbs: u.sliceThumbs
                                    })}
                                    className="h-7 px-3 text-xs bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100 rounded-lg font-bold shadow-sm whitespace-nowrap inline-flex items-center gap-1"
                                    title="点击放大查看该课切出的所有高清原图"
                                  >
                                    <Eye className="w-3.5 h-3.5 text-blue-600" />
                                    <span>预览原图 ({u.sliceThumbs.length}P)</span>
                                  </Button>
                                ) : (
                                  <span className="text-gray-300 text-xs font-medium">待切片</span>
                                )}
                              </td>

                              {/* 🤖 知识点提取结果 */}
                              <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                {u.status === 'extracting' ? (
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 text-xs font-medium animate-pulse whitespace-nowrap">
                                    🤖 AI 识别中...
                                  </span>
                                ) : u.status === 'success' ? (
                                  <div className="inline-flex items-center gap-1.5 text-xs bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1 rounded-lg font-medium shadow-sm whitespace-nowrap">
                                    <span className="font-bold">{u.vocabCount} 词</span>
                                    <span className="text-emerald-300">·</span>
                                    <span className="font-bold">{u.patternCount} 句</span>
                                    {u.extraCount > 0 && (
                                      <>
                                        <span className="text-emerald-300">·</span>
                                        <span className="text-primary-700 font-bold">✨{u.extraCount} 拓展</span>
                                      </>
                                    )}
                                  </div>
                                ) : u.status === 'error' ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-danger-50 text-danger-700 border border-danger-200 text-xs font-bold whitespace-nowrap" title={u.errorMsg}>
                                      失败{u.errorMsg ? `：${u.errorMsg.slice(0, 24)}` : ''}
                                    </span>
                                    {!u.sliceVerified && (
                                      <Button variant="ghost" size="sm" onClick={() => handleSliceOutlineUnits(idx)} disabled={busy}
                                        className="h-6 px-2 text-[11px] text-amber-700 hover:bg-amber-50 font-bold rounded-md">重试切片</Button>
                                    )}
                                    <Button
                                      variant="ghost" size="sm"
                                      onClick={() => handleStartAiExtraction(idx)}
                                      disabled={slicingUnits || extractingAi}
                                      className="h-6 px-2 text-[11px] text-danger-700 hover:bg-danger-50 font-bold rounded-md"
                                    >
                                      重试
                                    </Button>
                                  </div>
                                ) : (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleStartAiExtraction(idx)}
                                    disabled={slicingUnits || extractingAi}
                                    className="h-7 px-2.5 text-xs text-primary-700 hover:bg-primary-50 font-bold border border-primary-200 hover:border-primary-300 bg-white rounded-lg shadow-sm whitespace-nowrap inline-flex items-center"
                                    title="单独调用 AI 识别此课时"
                                  >
                                    ⚡ 提取此课
                                  </Button>
                                )}
                              </td>
                            </tr>
                          );
                        });
                      })()}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 切片原图查看弹窗 */}
        {previewSliceModal && (
          <div className="fixed inset-0 z-[70] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-gray-200">
              <div className="p-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/70">
                <div className="flex items-center gap-2">
                  <Camera className="w-4 h-4 text-amber-600" />
                  <span className="font-bold text-gray-900 text-sm">{previewSliceModal.title}</span>
                  <Badge variant="outline" className="text-xs bg-amber-50 text-amber-800 border-amber-200">
                    共 {previewSliceModal.thumbs.length} 页切图
                  </Badge>
                </div>
                <button
                  onClick={() => setPreviewSliceModal(null)}
                  className="w-8 h-8 rounded-full hover:bg-gray-200 flex items-center justify-center text-gray-500 hover:text-gray-900 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-4 bg-gray-100/60 flex-1">
                {previewSliceModal.thumbs.map((t, i) => (
                  <div key={i} className="bg-white p-2.5 rounded-xl border border-gray-200 shadow-sm flex flex-col items-center">
                    <div className="w-full aspect-[3/4] bg-gray-50 rounded-lg overflow-hidden flex items-center justify-center border border-gray-100 mb-2">
                      <img src={t.url} alt={`Page ${t.pageNum}`} className="w-full h-full object-contain" />
                    </div>
                    <div className="text-xs font-bold text-gray-800 flex items-center justify-between w-full px-1">
                      <span>课本第 {t.pageNum} 页</span>
                      <span className="text-gray-400 font-normal">PDF P{t.pdfPage}</span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="p-3 bg-white border-t border-gray-100 flex justify-end">
                <Button variant="primary" size="sm" onClick={() => setPreviewSliceModal(null)}>
                  确认切片无误，关闭预览
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Modal Footer */}
        <div className="px-3 sm:px-6 py-4 border-t border-gray-100 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <Button variant="outline" onClick={requestClose}>
            关闭窗口
          </Button>

          {outline.some(u => u.selected && (u.sliceVerified || u.extractedData)) && (
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <Button
                variant="outline"
                onClick={() => handleCommitAll(false)}
                disabled={savingAll || slicingUnits || extractingAi}
                className="px-4 border-emerald-300 text-emerald-800 hover:bg-emerald-50 font-bold flex items-center gap-1.5 shadow-sm"
                title="保存切片大纲到系统并保留当前窗口，方便继续进行 AI 知识点识别"
              >
                {savingAll ? <Loader className="w-4 h-4 mr-1.5 animate-spin" /> : <Save className="w-4 h-4 mr-1.5 text-emerald-600" />}
                💾 仅保存大纲与切片 (保留窗口)
              </Button>

              <Button
                variant="success"
                onClick={() => handleCommitAll(true)}
                disabled={savingAll || slicingUnits || extractingAi}
                className="px-5 shadow-md font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-2"
                title="保存所有已选大纲、切片及知识点到数据库，并关闭当前导入窗口"
              >
                {savingAll ? <Loader className="w-4 h-4 mr-2 animate-spin" /> : <CheckCheck className="w-4 h-4 mr-2" />}
                {savingAll ? '正在保存入库...' : `💾 保存并完成退出 (${outline.filter(u => u.selected && (u.sliceVerified || u.extractedData)).length} 课时)`}
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

// 教材库管理子组件
function BooksManageModal({ books, onClose }) {
  const [list, setList] = useState(books || []);
  const [editingCode, setEditingCode] = useState(null);
  const [form, setForm] = useState({
    code: '',
    name: '',
    series: '',
    structure_type: 'unit',
    workbook_align: '',
    level: '',
    publisher: '',
    total_units: 8,
    description: '',
    schema_type: 'general_english',
    target_age: ''
  });

  // 提取现有系列列表
  const existingSeries = Array.from(new Set(list.map(b => b.series).filter(Boolean)));

  const handleSaveBook = async (e) => {
    e.preventDefault();
    const code = (form.code || '').trim();
    if (!code || !form.name?.trim()) return showToast('Code 和名称必填', 'error');
    if (!isValidBookCode(code)) return showToast('教材代码只能含字母、数字、点、下划线、连字符', 'error');
    try {
      // 不编造默认值：未填的年龄/出版社/对齐方式不写回（编辑时保留原值由后端合并语义决定，前端不伪造）
      const schemaObj = {
        type: form.schema_type || 'general_english',
        structure_type: form.structure_type || 'unit',
        ...(form.workbook_align ? { workbook_align: form.workbook_align } : {}),
        ...(form.target_age?.trim() ? { target_age: form.target_age.trim() } : {})
      };
      const payload = {
        code,
        name: form.name.trim(),
        series: form.series?.trim() || '',
        structure_type: form.structure_type || 'unit',
        ...(form.level ? { level: form.level } : {}),
        ...(form.publisher?.trim() ? { publisher: form.publisher.trim() } : {}),
        total_units: Number(form.total_units) || 8,
        description: form.description || '',
        content_schema: schemaObj
      };
      await tb.saveBook(editingCode, payload);
      const resp = await tb.listBooks();
      setList(resp.data || []);
      setEditingCode(null);
      setForm({ code: '', name: '', series: '', structure_type: 'unit', workbook_align: '', level: '', publisher: '', total_units: 8, description: '', schema_type: 'general_english', target_age: '' });
      showToast('✅ 教材已保存', 'success');
    } catch (err) {
      showToast('保存失败: ' + err.message, 'error');
    }
  };

  const handleDeleteBook = async (code) => {
    if (!confirm(`确定删除教材 ${code} 及其所有单元内容吗？`)) return;
    try {
      await tb.deleteBook(code);
      const resp = await tb.listBooks();
      setList(resp.data || []);
      showToast(`✅ 已删除教材 ${code}`, 'success');
    } catch (err) {
      showToast('删除失败: ' + err.message, 'error');
    }
  };

  const requestClose = () => {
    const dirty = editingCode || form.code?.trim() || form.name?.trim();
    if (dirty && !confirm('教材表单有未保存内容，关闭将丢失。确定关闭？')) return;
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
      <Card className="w-full max-w-2xl shadow-2xl border-0 overflow-hidden flex flex-col max-h-[85vh]">
        <CardHeader className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-white shrink-0">
          <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
            <Layers className="w-5 h-5 text-primary-600" />
            教材系列与目录管理
          </h2>
          <Button variant="ghost" size="sm" onClick={requestClose} className="w-8 h-8 p-0 rounded-full" aria-label="关闭教材管理">
            <X className="w-5 h-5 text-gray-400" />
          </Button>
        </CardHeader>

        <div className="p-6 overflow-y-auto space-y-6 bg-gray-50/50">
          <form onSubmit={handleSaveBook} className="p-5 bg-white border border-gray-200 rounded-xl space-y-4 shadow-sm">
            <div className="text-sm font-bold text-gray-900 border-b border-gray-100 pb-2">
              {editingCode ? `编辑教材: ${editingCode}` : '➕ 新增教材 / 系列'}
            </div>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">所属教材系列 (Series - 一级分类)</label>
                <input
                  type="text"
                  list="series-options"
                  value={form.series}
                  onChange={e => setForm({ ...form, series: e.target.value })}
                  placeholder="如 Everybody Up / Oxford Phonics..."
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
                />
                <datalist id="series-options">
                  {existingSeries.map(s => <option key={s} value={s} />)}
                  <option value="Everybody Up" />
                  <option value="Oxford Phonics World" />
                  <option value="自然拼读 (Phonics)" />
                  <option value="Wonders" />
                  <option value="Reach Higher" />
                  <option value="剑桥少儿英语" />
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">教材代码 (Code)</label>
                <input
                  type="text"
                  disabled={!!editingCode}
                  value={form.code}
                  onChange={e => setForm({ ...form, code: e.target.value })}
                  placeholder="如 EU-L4 / WE-P / OPW-1"
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none font-bold text-gray-900 disabled:opacity-60"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">教材全称</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  placeholder="如 Phonics 1 / Everybody Up 4"
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">目录结构类型 (Structure Type)</label>
                <select
                  value={form.structure_type || 'unit'}
                  onChange={e => setForm({ ...form, structure_type: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none font-medium text-gray-800"
                >
                  <option value="unit">按 Unit 单元 (如 Unit 1 ~ 8，适合综合课本、Oxford Phonics 等)</option>
                  <option value="lesson">按 Lesson 课时 (如 Lesson 1 ~ 16，适合 WhaleEnglish 拼读/专项)</option>
                  <option value="chapter">按 Chapter 章节 (如 Chapter 1 ~ 10，适合阅读)</option>
                  <option value="story">按 Story 故事/绘本 (适合绘本分级)</option>
                </select>
              </div>
            </div>

            {/* AI 提取方案与体系配置 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">AI 提取方案 / 教材体系</label>
                <select
                  value={form.schema_type || 'general_english'}
                  onChange={e => {
                    const t = e.target.value;
                    const struct = t === 'graded_reader' ? 'story' : form.structure_type;
                    setForm({ ...form, schema_type: t, structure_type: struct });
                  }}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none font-medium text-gray-800"
                >
                  <option value="general_english">📖 综合英语 (词汇、日常交际句型、语法焦点)</option>
                  <option value="phonics">🔤 自然拼读 (字母音素、拼读生词、视读词)</option>
                  <option value="graded_reader">📚 分级阅读 / 绘本 (核心词句、故事理解、问答)</option>
                  <option value="grammar">📝 专项语法 (语法规则公式、典型例句、练习)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">配套练习册 (Workbook) 对齐模式</label>
                <select
                  value={form.workbook_align || ''}
                  onChange={e => setForm({ ...form, workbook_align: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none font-medium text-gray-800"
                >
                  <option value="">未设置（不写回默认值）</option>
                  <option value="page">📖 按页码对齐 (如 Everybody Up 课本与练习册页码 1:1 一致)</option>
                  <option value="unit">📦 按单元对齐 (如 Oxford Phonics World 练习册独立按单元切片)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">目标年龄 / 年级描述</label>
                <input
                  type="text"
                  value={form.target_age || ''}
                  onChange={e => setForm({ ...form, target_age: e.target.value })}
                  placeholder={form.schema_type === 'phonics' ? '4-8 岁' : '5-12 岁'}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">CEFR 等级</label>
                <select
                  value={form.level}
                  onChange={e => setForm({ ...form, level: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
                >
                  <option value="">未设置</option>
                  <option value="Pre-A1">Pre-A1</option>
                  <option value="A1">A1</option>
                  <option value="A1+">A1+</option>
                  <option value="A2">A2</option>
                  <option value="B1">B1</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">总单元/课时数</label>
                <input
                  type="number"
                  value={form.total_units}
                  onChange={e => setForm({ ...form, total_units: parseInt(e.target.value) || 8 })}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:bg-white focus:ring-2 focus:ring-primary-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              {editingCode && (
                <Button
                  variant="outline" size="sm"
                  onClick={() => {
                    setEditingCode(null);
                    setForm({ code: '', name: '', series: '', structure_type: 'unit', workbook_align: '', level: '', publisher: '', total_units: 8, description: '', schema_type: 'general_english', target_age: '' });
                  }}
                >
                  取消
                </Button>
              )}
              <Button type="submit" size="sm">
                {editingCode ? '更新配置' : '确认添加'}
              </Button>
            </div>
          </form>

          <div className="space-y-3">
            <div className="text-sm font-bold text-gray-900 px-1">现有教材列表 ({list.length})</div>
            <div className="grid gap-2">
              {list.map(b => (
                <div key={b.code} className="flex items-center justify-between p-4 bg-white border border-gray-200 rounded-xl hover:shadow-md transition-shadow group">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-primary-50 rounded-lg flex items-center justify-center text-primary-600">
                      <Book className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <span className="font-bold text-gray-900 text-sm">{b.name}</span>
                        <Badge variant="secondary" className="px-1.5 py-0 text-[10px] bg-gray-100 uppercase">{b.level}</Badge>
                        {b.series && <Badge variant="outline" className="px-1.5 py-0 text-[10px] border-primary-200 text-primary-700 bg-primary-50/50">{b.series}</Badge>}
                        <Badge variant="outline" className="px-1.5 py-0 text-[10px] border-blue-200 text-blue-700 bg-blue-50/60">
                          {b.content_schema?.type === 'phonics' ? '🔤 自然拼读' : (b.content_schema?.type === 'graded_reader' ? '📚 分级阅读' : (b.content_schema?.type === 'grammar' ? '📝 语法课本' : '📖 综合英语'))}
                        </Badge>
                        {(b.content_schema?.workbook_align === 'unit' || b.code?.startsWith('OPW')) && (
                          <Badge variant="outline" className="px-1.5 py-0 text-[10px] border-purple-200 text-purple-700 bg-purple-50/70">
                            📦 练习册按单元对齐
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-gray-500 font-mono">{b.code} · 共 {b.total_units || 8} 单元</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => {
                        setEditingCode(b.code);
                        setForm({
                          code: b.code,
                          name: b.name,
                          series: b.series || '',
                          structure_type: b.content_schema?.structure_type || b.structure_type || (b.code?.startsWith('WE-') ? 'lesson' : 'unit'),
                          workbook_align: b.content_schema?.workbook_align || '',
                          level: b.level || '',
                          publisher: b.publisher || '',
                          total_units: b.total_units || 8,
                          description: b.description || '',
                          schema_type: b.content_schema?.type || (b.name?.toLowerCase().includes('phonics') ? 'phonics' : 'general_english'),
                          target_age: b.content_schema?.target_age || ''
                        });
                      }}
                      className="p-2 text-gray-400 hover:text-primary-600 hover:bg-primary-50 rounded-lg transition-colors"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteBook(b.code)}
                      className="p-2 text-gray-400 hover:text-danger-600 hover:bg-danger-50 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ============================================================
// 🗑️ 课时/单元大纲删除管理 Modal
// ============================================================
function DeleteUnitsModal({ bookCode, bookName, units = [], onDeleteSingle, onBatchDelete, onClearAll, onClose }) {
  const [selectedNums, setSelectedNums] = useState([]);

  const toggleSelect = (num) => {
    setSelectedNums(prev => prev.includes(num) ? prev.filter(n => n !== num) : [...prev, num]);
  };

  const selectAll = () => {
    if (selectedNums.length === units.length) {
      setSelectedNums([]);
    } else {
      setSelectedNums(units.map(u => u.unit_number));
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/80">
          <div>
            <h3 className="font-bold text-gray-900 flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-red-500" />
              删除课时 / 单元选项
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              {bookCode} · {bookName || '教材目录管理'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="p-4 border-b border-gray-100 bg-red-50/40 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              onClick={selectAll}
              className="text-xs font-medium text-gray-700 hover:text-primary-600 bg-white border border-gray-200 px-2.5 py-1 rounded-md shadow-xs transition-colors"
            >
              {selectedNums.length === units.length ? '全不选' : '全选'}
            </button>
            <span className="text-xs text-gray-600">
              已勾选 <span className="font-bold text-red-600">{selectedNums.length}</span> / {units.length} 项
            </span>
          </div>

          <button
            onClick={() => onClearAll(bookCode)}
            className="text-xs text-red-600 hover:text-red-700 hover:bg-red-100/60 px-2 py-1 rounded transition-colors font-bold"
          >
            ⚠️ 清空整本目录
          </button>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-1.5 divide-y divide-gray-50">
          {units.length === 0 ? (
            <div className="py-8 text-center text-xs text-gray-400">
              当前教材暂无课时或单元
            </div>
          ) : (
            units.map(u => {
              const checked = selectedNums.includes(u.unit_number);
              const hasContent = u.has_content || u.content_count > 0;
              const title = u.unit_title || `Unit ${u.unit_number}`;
              return (
                <div
                  key={u.unit_number}
                  onClick={() => toggleSelect(u.unit_number)}
                  className={`flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition-colors ${
                    checked ? 'bg-red-50/70 border border-red-200' : 'hover:bg-gray-50 border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(u.unit_number)}
                      onClick={(e) => e.stopPropagation()}
                      className="rounded border-gray-300 text-red-600 focus:ring-red-500 w-4 h-4 cursor-pointer"
                    />
                    <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 shrink-0">
                      U{u.unit_number}
                    </span>
                    <span className="text-xs font-medium text-gray-900 truncate">
                      {title}
                    </span>
                    {hasContent && (
                      <Badge variant="secondary" className="text-[10px] bg-green-50 text-green-700 border border-green-200 shrink-0">
                        已录入
                      </Badge>
                    )}
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSingle(bookCode, u.unit_number, title);
                    }}
                    className="p-1 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors shrink-0"
                    title={`删除 ${title}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-gray-100 bg-gray-50/80 flex items-center justify-between">
          <Button variant="ghost" size="sm" onClick={onClose}>
            取消
          </Button>

          <Button
            variant="danger"
            size="sm"
            disabled={selectedNums.length === 0}
            onClick={() => onBatchDelete(bookCode, selectedNums)}
            className="bg-red-600 hover:bg-red-700 text-white font-bold shadow-sm"
          >
            <Trash2 className="w-4 h-4 mr-1.5" />
            彻底删除选中的 {selectedNums.length} 项
          </Button>
        </div>
      </div>
    </div>
  );
}
