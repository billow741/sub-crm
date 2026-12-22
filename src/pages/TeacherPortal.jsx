import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Clock, User, CheckCircle, XCircle, Calendar, Edit, Plus, X, Search, FileText, Trash2, ChevronLeft, ChevronRight, Copy, AlertTriangle, Link2 } from 'lucide-react';
import { teacherOps, classOps, API_BASE_URL, notifyUnauthorized } from '../store';
import { Card, CardHeader, CardContent } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { showToast } from '../components/toast';
import { feedbackComplete, isMissingFeedback } from '../utils/feedback';
import { loadAlertIgnores } from '../utils/alertIgnores';

const STATUS_LABELS = {
  scheduled: '已预约',
  completed: '已完成',
  cancelled: '已取消',
  absent: '缺席'
};

const STATUS_VARIANTS = {
  scheduled: 'warning',
  completed: 'success',
  cancelled: 'default',
  absent: 'danger'
};



const localDateStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const shiftDate = (dateStr, days) => { const [y,m,dd]=dateStr.split('-').map(Number); const d=new Date(y,m-1,dd+days); return localDateStr(d); };
const weekdayLabel = (dateStr) => { const [y,m,dd]=dateStr.split('-').map(Number); return '周'+'日一二三四五六'[new Date(y,m-1,dd).getDay()]; };
// 已反馈统一口径见 utils/feedback
const extractUrl = (text) => { const m=String(text||'').match(/https?:\/\/[^\s]+/); return m?m[0]:''; };
const classEnded = (cls) => {
  if (cls.status === 'completed') return true;
  if (!cls.date) return false;
  const end = cls.end_time ? `${cls.date}T${String(cls.end_time).substring(0,5)}:00` : `${cls.date}T23:59:59`;
  return new Date(end).getTime() < Date.now();
};
// 反馈状态（2026-12-22 教师审核 A 严格口径，与教师卡/报错中心/角标一致）:
// done 五维+正文完整 / pending 待反馈(completed+昨日及更早+未完整) /
// incomplete 已完课但反馈未完整(今天及以后，不计欠反馈) /
// unconfirmed 已过时未确认完课(scheduled/in_progress，不计欠反馈) /
// upcoming 未开始 / other 取消缺席
const feedbackState = (cls) => {
  if (cls.status === 'cancelled' || cls.status === 'absent') return 'other';
  if (feedbackComplete(cls)) return 'done';
  if (isMissingFeedback(cls, { today: localDateStr() })) return 'pending';
  if (cls.status === 'completed') return 'incomplete';
  if (classEnded(cls)) return 'unconfirmed';
  return 'upcoming';
};
// 反馈 7 天锁定（Roger 口径）：已完整提交的反馈，课后 7 天内可改，超 7 天锁定只读；
// 未完整/欠反馈不锁（历史欠反馈仍可补填）。后端须同口径强制，前端先行拦截并明示。
const FEEDBACK_LOCK_DAYS = 7;
const feedbackLocked = (cls) => {
  if (!cls || cls.status !== 'completed' || !feedbackComplete(cls)) return false;
  // 7 天从反馈提交日起算（fb_submitted_at）；无提交时间戳时以课日兜底
  const base = String(cls.fb_submitted_at || cls.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return false;
  return localDateStr() > shiftDate(base, FEEDBACK_LOCK_DAYS);
};
const durationLabel = (cls) => {
  if (cls.duration) return `${cls.duration} 分钟`;
  if (cls.start_time && cls.end_time) {
    const [sh,sm]=String(cls.start_time).substring(0,5).split(':').map(Number);
    const [eh,em]=String(cls.end_time).substring(0,5).split(':').map(Number);
    const mins=(eh*60+em)-(sh*60+sm);
    if (mins>0) return `${mins} 分钟`;
  }
  return '';
};
function FeedbackBadge({ cls, ignored }) {
  const st = feedbackState(cls);
  if (st==='pending' && ignored) return <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-400 whitespace-nowrap" title="已忽略欠反馈报错">已忽略待反馈</span>;
  if (st==='done') return <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-700 whitespace-nowrap"><CheckCircle className="w-3.5 h-3.5" />已反馈</span>;
  if (st==='pending') return <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-700 whitespace-nowrap"><AlertTriangle className="w-3.5 h-3.5" />待反馈</span>;
  if (st==='incomplete') return <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-700 whitespace-nowrap">反馈未完整</span>;
  if (st==='unconfirmed') return <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-700 whitespace-nowrap">未确认完课</span>;
  if (st==='other') return <Badge variant={STATUS_VARIANTS[cls.status]}>{STATUS_LABELS[cls.status]||cls.status}</Badge>;
  return <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-700 whitespace-nowrap">未开始</span>;
}

export default function TeacherPortal() {
  const { teacherId } = useParams();
  const [teacher, setTeacher] = useState(null);
  const [allTeacherClasses, setAllTeacherClasses] = useState([]);
  const [selectedDate, setSelectedDate] = useState(() => localDateStr());
  const [copiedId, setCopiedId] = useState(null);
  const [upcomingClasses, setUpcomingClasses] = useState([]);
  const [pastClasses, setPastClasses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [feedbackError, setFeedbackError] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [selectedClass, setSelectedClass] = useState(null);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);

  const [feedbackForm, setFeedbackForm] = useState({});
  const [pronErrors, setPronErrors] = useState([]);
  const [gramErrors, setGramErrors] = useState([]);
  const [textbooksList, setTextbooksList] = useState([]);
  const [alertIgnores, setAlertIgnores] = useState({ missingLink: new Set(), overdueFeedback: new Set() });
  const [ignoresError, setIgnoresError] = useState('');
  const [textbooksError, setTextbooksError] = useState('');

  useEffect(() => {
    loadTeacherData();
    loadTextbooks();
  }, [teacherId]);

  const loadTextbooks = async () => {
    try {
      // crm_token 是裸字符串存储，不能 JSON.parse（旧写法必抛被吞、教材恒空，审核 A8）
      const token = localStorage.getItem('crm_token') || '';
      const res = await fetch(`${API_BASE_URL}/textbooks`, { credentials:'include', headers: token ? { Authorization: 'Bearer ' + token } : {} });
      if (res.status === 401) notifyUnauthorized();
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message || json?.message || `HTTP ${res.status}`);
      setTextbooksList(Array.isArray(json?.data) ? json.data : []);
      setTextbooksError('');
    } catch (e) {
      setTextbooksError(e.message || '教材列表加载失败');
    }
  };

  const loadTeacherData = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const teacherData = await teacherOps.getById(teacherId);
      setTeacher(teacherData);

      // 门户只拉本教师课程（后端 teacher_id 过滤 + 分页拉全），不再拉全校前端过滤
      // 忽略名单失败显式提示（计数可能含已忽略），不静默当空名单
      setIgnoresError('');
      const [teacherClasses, ignores] = await Promise.all([
        classOps.getAll({ teacher_id: teacherId }),
        loadAlertIgnores({ throwOnError: true }).catch((err) => {
          setIgnoresError(err.message || '忽略名单加载失败');
          return { missingLink: new Set(), overdueFeedback: new Set() };
        }),
      ]);
      setAlertIgnores(ignores);
      setAllTeacherClasses(teacherClasses);

      const today = localDateStr();
      const upcoming = teacherClasses.filter(c => c.date > today && c.status === 'scheduled');
      const past = teacherClasses.filter(c => c.date < today);
      upcoming.sort((a, b) => (a.date+(a.start_time||'')).localeCompare(b.date+(b.start_time||'')));
      past.sort((a, b) => (b.date+(b.start_time||'')).localeCompare(a.date+(a.start_time||'')));
      setUpcomingClasses(upcoming.slice(0, 10));
      setPastClasses(past.slice(0, 20));
    } catch (err) {
      console.error('Load error:', err);
      setLoadError(err.message || '加载失败');
    }
    setLoading(false);
  };

  const handleOpenFeedback = (cls) => {
    setSelectedClass(cls);
    setFeedbackForm({
      fb_lesson_level: cls.fb_lesson_level || '',
      fb_unit: cls.fb_unit || '',
      fb_lesson: cls.fb_lesson || '',
      fb_vocab: cls.fb_vocab || '',
      fb_patterns: cls.fb_patterns || '',
      fb_grammar: cls.fb_grammar || '',
      fb_teacher_message: cls.fb_teacher_message || '',
      // 五维去默认造分：已有评分回显，未评为 null 须逐项点选（与教师端口径一致）
      fb_score_phonics: cls.fb_score_phonics ?? null,
      fb_score_vocab: cls.fb_score_vocab ?? null,
      fb_score_speaking: cls.fb_score_speaking ?? null,
      fb_score_listening: cls.fb_score_listening ?? null,
      fb_score_engagement: cls.fb_score_engagement ?? null,
      fb_homework: cls.fb_homework || '',
      fb_next_preview: cls.fb_next_preview || '',
      fb_recording: cls.fb_recording || '',
      textbook_code: cls.textbook_code || '',
      unit_number: cls.unit_number || '',
      page_from: cls.page_from || '',
      page_to: cls.page_to || '',
      // 状态不默认 completed：scheduled 须显式选择完课/缺席/取消
      status: (cls.status === 'scheduled' || cls.status === 'in_progress') ? '' : (cls.status || '')
    });
    try { setPronErrors(JSON.parse(cls.fb_pronunciation_errors || '[]')); } catch { setPronErrors([]); }
    try { setGramErrors(JSON.parse(cls.fb_grammar_errors || '[]')); } catch { setGramErrors([]); }
    setFeedbackError('');
    setShowFeedbackModal(true);
  };

  const SCORE_KEYS = ['fb_score_phonics', 'fb_score_vocab', 'fb_score_speaking', 'fb_score_listening', 'fb_score_engagement'];
  const handleSubmitFeedback = async (e) => {
    e.preventDefault();
    if (submittingFeedback) return;
    // 真闭环校验：五维必点、评语必填（已反馈口径）、scheduled 必须选完课状态
    // 缺席免五维与评语（审核 D）：学生没来上课不打分、不编评语
    const isAbsent = feedbackForm.status === 'absent';
    if (!isAbsent && SCORE_KEYS.some(k => !feedbackForm[k])) {
      setFeedbackError('五维评分须逐项点选，未评分不能提交（不默认造分）。学生缺席请在完课确认选「学生缺席」，可免填五维。');
      return;
    }
    if (!isAbsent && !String(feedbackForm.fb_teacher_message || '').trim()) {
      setFeedbackError('综合评语不能为空：已反馈以评语为准，空评语不算已反馈。');
      return;
    }
    if ((selectedClass.status === 'scheduled' || selectedClass.status === 'in_progress') && !feedbackForm.status) {
      setFeedbackError('请选择完课确认（已完成扣课时 / 缺席 / 取消），未选择不提交、不假成功。');
      return;
    }
    if (feedbackLocked(selectedClass)) {
      setFeedbackError(`该课反馈提交已超过 ${FEEDBACK_LOCK_DAYS} 天，已锁定不能修改。如需更正请联系管理员走更正流程。`);
      return;
    }
    // 缺席/取消不能覆盖已完整反馈（审核 C）
    if ((feedbackForm.status === 'absent' || feedbackForm.status === 'cancelled') && feedbackComplete(selectedClass)) {
      setFeedbackError('该课已有完整反馈，不能改判缺席/取消覆盖反馈。如状态有误请联系管理员处理。');
      return;
    }
    setFeedbackError('');
    setSubmittingFeedback(true);
    try {
      // A2：先 PATCH 反馈（不带 status），再走完课/状态端点。
      // 旧写法反馈+status=completed 同单 PATCH，管理员路径必 400 且反馈不落。
      const { status: _formStatus, ...feedbackOnly } = feedbackForm;
      await classOps.update(selectedClass.id, {
        ...feedbackOnly,
        textbook_code: feedbackOnly.textbook_code || null,
        unit_number: feedbackOnly.unit_number === '' || feedbackOnly.unit_number == null ? null : Number(feedbackOnly.unit_number),
        page_from: feedbackOnly.page_from === '' || feedbackOnly.page_from == null ? null : Number(feedbackOnly.page_from),
        page_to: feedbackOnly.page_to === '' || feedbackOnly.page_to == null ? null : Number(feedbackOnly.page_to),
        fb_pronunciation_errors: pronErrors.length ? JSON.stringify(pronErrors) : null,
        fb_grammar_errors: gramErrors.length ? JSON.stringify(gramErrors) : null,
      });
      let updated = null;
      if (selectedClass.status === 'scheduled' || selectedClass.status === 'in_progress') {
        if (feedbackForm.status === 'completed') {
          updated = await classOps.complete(selectedClass.id);
        } else if (feedbackForm.status === 'absent' || feedbackForm.status === 'cancelled') {
          updated = await classOps.update(selectedClass.id, { status: feedbackForm.status });
        }
      }
      // 后端未真正落状态时明示拦截，不弹假成功（反馈已落，提示只差状态确认）
      if ((selectedClass.status === 'scheduled' || selectedClass.status === 'in_progress') && feedbackForm.status
        && updated && updated.status && updated.status !== feedbackForm.status) {
        setFeedbackError(`反馈已保存，但后端未确认完课状态（仍为 ${updated.status}），请刷新核对或联系管理员。`);
        loadTeacherData();
        return;
      }
      setShowFeedbackModal(false);
      setSelectedClass(null);
      loadTeacherData();
      showToast('反馈提交成功！', 'success');
    } catch (err) {
      setFeedbackError('提交失败：' + err.message);
      showToast('提交失败：' + err.message, 'error');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const formatTime = (time) => {
    if (!time) return '';
    return time.substring(0, 5);
  };

  const addPronError = () => setPronErrors([...pronErrors, { wrong: '', right: '' }]);
  const removePronError = (i) => setPronErrors(pronErrors.filter((_, idx) => idx !== i));
  const updatePronError = (i, field, val) => setPronErrors(pronErrors.map((e, idx) => idx === i ? { ...e, [field]: val } : e));

  const addGramError = () => setGramErrors([...gramErrors, { wrong: '', right: '' }]);
  const removeGramError = (i) => setGramErrors(gramErrors.filter((_, idx) => idx !== i));
  const updateGramError = (i, field, val) => setGramErrors(gramErrors.map((e, idx) => idx === i ? { ...e, [field]: val } : e));



  const todayStr = localDateStr();
  const dayClasses = allTeacherClasses.filter(c => c.date === selectedDate)
    .sort((a,b)=>(a.start_time||'').localeCompare(b.start_time||''));
  const summary = {
    total: dayClasses.length,
    done: dayClasses.filter(c=>feedbackState(c)==='done').length,
    // 待反馈严格口径全量计数（completed+昨日及更早+未完整，扣已忽略），不随所选日期变
    pending: allTeacherClasses.filter(c=>feedbackState(c)==='pending' && !alertIgnores.overdueFeedback.has(Number(c.id))).length,
    // 未填链接只算 scheduled/in_progress（已完成/取消/缺席不算）
    noLink: dayClasses.filter(c=>(c.status==='scheduled'||c.status==='in_progress')&&!String(c.class_link||'').trim()&&!alertIgnores.missingLink.has(Number(c.id))).length,
  };
  const copyLink = async (cls) => {
    const url = extractUrl(cls.class_link) || String(cls.class_link||'').trim();
    if (!url) return;
    try { await navigator.clipboard.writeText(url); } catch {
      const ta=document.createElement('textarea'); ta.value=url; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    setCopiedId(cls.id); setTimeout(()=>setCopiedId(null), 1500);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col items-center justify-center p-8">
        <div className="w-12 h-12 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin"></div>
        <p className="mt-4 text-gray-500 font-medium">加载中，请稍候...</p>
      </div>
    );
  }

  if (loadError && !teacher) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <Card className="max-w-md w-full p-8 text-center border-rose-200 bg-rose-50/60 shadow-lg">
          <AlertTriangle className="w-10 h-10 mx-auto mb-3 text-rose-400" />
          <h2 className="text-xl font-bold text-rose-700 mb-2">教师门户加载失败</h2>
          <p className="text-rose-500 text-sm">{loadError}</p>
          <Button variant="outline" size="sm" onClick={loadTeacherData} className="mt-4 bg-white">重试</Button>
        </Card>
      </div>
    );
  }

  if (!teacher) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <Card className="max-w-md w-full p-8 text-center border-0 shadow-lg">
          <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <User className="w-8 h-8 text-gray-400" />
          </div>
          <h2 className="text-xl font-bold text-gray-800 mb-2">教师不存在</h2>
          <p className="text-gray-500 text-sm">请检查链接或教师ID是否正确</p>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 pb-12">
      <div className="bg-white shadow-sm border-b border-gray-100 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-primary-100 rounded-full flex items-center justify-center shadow-inner">
                <User className="w-6 h-6 text-primary-600" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-gray-900">{teacher.name} 的教师门户</h1>
                <p className="text-sm text-gray-500 font-medium">
                  {teacher.subjects?.length > 0 ? `可授科目：${teacher.subjects.join(', ')} · ` : ''}每日教学情况 · 上课链接与反馈完成状态一目了然
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-xl px-2 py-1.5 shadow-sm">
              <button type="button" aria-label="前一天" onClick={()=>setSelectedDate(shiftDate(selectedDate,-1))} className="p-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100"><ChevronLeft className="w-4 h-4" /></button>
              <input type="date" aria-label="选择日期" value={selectedDate} onChange={e=>e.target.value&&setSelectedDate(e.target.value)} className="text-sm font-semibold text-gray-800 outline-none" />
              <span className="text-sm text-gray-500">{weekdayLabel(selectedDate)}</span>
              <button type="button" aria-label="后一天" onClick={()=>setSelectedDate(shiftDate(selectedDate,1))} className="p-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100"><ChevronRight className="w-4 h-4" /></button>
              <button type="button" onClick={()=>setSelectedDate(todayStr)} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700">回到今天</button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5">
        <Card className="px-4 py-2.5 border-indigo-200 bg-indigo-50/60 text-[13px] text-indigo-800 flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>👁 <b>管理员观察模式</b>：教师本人走独立教师门户，在此提交反馈属管理员代填</span>
          <span>反馈 {FEEDBACK_LOCK_DAYS} 天后锁定</span>
          <span>薪资不进门户</span>
          <span>内部备注（notes）仅管理员可见</span>
          {(teacher.notes || teacher.internal_notes) && (
            <span className="text-indigo-900">教师内部备注（仅管理员）：{teacher.internal_notes || teacher.notes}</span>
          )}
        </Card>
        {ignoresError && (
          <Card className="p-4 border-amber-200 bg-amber-50/60 text-sm text-amber-700 flex items-center justify-between gap-3">
            <span>忽略名单加载失败：{ignoresError}（待反馈/未填链接计数可能包含已忽略项）</span>
            <Button variant="outline" size="sm" onClick={loadTeacherData} className="bg-white shrink-0">重试</Button>
          </Card>
        )}
        {textbooksError && (
          <Card className="p-4 border-amber-200 bg-amber-50/60 text-sm text-amber-700 flex items-center justify-between gap-3">
            <span>教材列表加载失败：{textbooksError}</span>
            <Button variant="outline" size="sm" onClick={loadTextbooks} className="bg-white shrink-0">重试</Button>
          </Card>
        )}
        <section>
          <div className="grid grid-cols-4 gap-2 sm:gap-3 mb-5">
            <Card className="px-2.5 py-2 sm:px-4 sm:py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5"><div className="text-[11px] sm:text-[13px] text-gray-500">{selectedDate===todayStr?'今日课程':'当日课程'}</div><div className="text-lg sm:text-2xl font-bold text-blue-700 whitespace-nowrap">{summary.total} 节</div></Card>
            <Card className="px-2.5 py-2 sm:px-4 sm:py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5"><div className="text-[11px] sm:text-[13px] text-gray-500">已完成反馈</div><div className="text-lg sm:text-2xl font-bold text-green-600 whitespace-nowrap">{summary.done} 节</div></Card>
            <Card className={`px-2.5 py-2 sm:px-4 sm:py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 ${summary.pending>0?'border-red-200 bg-red-50/60':''}`}><div className="text-[11px] sm:text-[13px] text-gray-500" title="昨日及更早已完课未完整">待反馈</div><div className="text-lg sm:text-2xl font-bold text-red-600 whitespace-nowrap">{summary.pending} 节</div></Card>
            <Card className="px-2.5 py-2 sm:px-4 sm:py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5"><div className="text-[11px] sm:text-[13px] text-gray-500">未填上课链接</div><div className="text-lg sm:text-2xl font-bold text-amber-600 whitespace-nowrap">{summary.noLink} 节</div></Card>
          </div>
          <div className="flex items-center gap-2 mb-4">
            <div className="p-1.5 bg-primary-100 rounded-lg"><Calendar className="w-5 h-5 text-primary-600" /></div>
            <h2 className="text-lg font-bold text-gray-900">{selectedDate===todayStr?'今日课程':'当日课程'} <span className="text-gray-400 font-normal text-sm ml-1">{selectedDate} {weekdayLabel(selectedDate)} · 全部 {dayClasses.length} 节（不分状态）</span></h2>
          </div>
          {dayClasses.length === 0 ? (
            <Card className="border-dashed border-2 border-gray-200 bg-gray-50/50 shadow-none">
              <CardContent className="p-12 text-center text-gray-400">
                <div className="w-16 h-16 bg-white rounded-full flex items-center justify-center mx-auto mb-3 shadow-sm"><Clock className="w-8 h-8 text-gray-300" /></div>
                <p className="font-medium text-gray-500">这一天没有安排课程</p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {dayClasses.map(cls => {
                const url = extractUrl(cls.class_link);
                const rawLink = String(cls.class_link||'').trim();
                const pending = feedbackState(cls)==='pending' && !alertIgnores.overdueFeedback.has(Number(cls.id));
                return (
                <Card key={cls.id} className={`hover:shadow-md transition-shadow ${pending?'border-l-4 border-l-red-500':''}`}>
                  <CardContent className="p-4 flex flex-col md:flex-row md:items-center gap-3 md:gap-5">
                    <div className="shrink-0 md:w-32">
                      <div className="font-bold text-gray-900">{formatTime(cls.start_time)}–{formatTime(cls.end_time)}</div>
                      <div className="text-xs text-gray-500 mt-0.5">{durationLabel(cls)}</div>
                    </div>
                    <div className="shrink-0 md:w-44 min-w-0">
                      <div className="font-semibold text-gray-800 truncate">{cls.student_name}{cls.student_english_name?`（${cls.student_english_name}）`:''}</div>
                      <div className="text-xs text-gray-500 mt-0.5 truncate">{cls.subject}{cls.textbook_code?` · ${cls.textbook_code}`:''}{cls.unit_number?` Unit ${cls.unit_number}`:''}</div>
                    </div>
                    <div className="flex-1 min-w-0 flex items-center gap-2">
                      {rawLink ? (<>
                        {url
                          ? <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 hover:underline truncate flex items-center gap-1"><Link2 className="w-3.5 h-3.5 shrink-0" />{rawLink}</a>
                          : <span className="text-sm text-gray-800 truncate flex items-center gap-1"><Link2 className="w-3.5 h-3.5 shrink-0 text-gray-400" />{rawLink}</span>}
                        <button type="button" onClick={()=>copyLink(cls)} className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-blue-50 text-blue-700 text-xs font-medium hover:bg-blue-100"><Copy className="w-3 h-3" />{copiedId===cls.id?'已复制':'复制'}</button>
                      </>) : (cls.status==='cancelled'||cls.status==='absent'
                        ? <span className="text-sm text-gray-400">{STATUS_LABELS[cls.status]}</span>
                        : cls.status==='completed'
                        ? <span className="text-sm text-gray-400">无链接记录</span>
                        : alertIgnores.missingLink.has(Number(cls.id))
                        ? <span className="text-sm text-gray-400" title="已忽略未填链接报错">已忽略未填链接</span>
                        : <span className="inline-flex items-center gap-1 text-sm font-medium text-amber-600"><AlertTriangle className="w-4 h-4" />未填上课链接</span>)}
                    </div>
                    <div className="shrink-0 flex items-center gap-2">
                      <FeedbackBadge cls={cls} ignored={alertIgnores.overdueFeedback.has(Number(cls.id))} />
                      <Button variant={cls.status==='scheduled'?'primary':'outline'} size="sm" onClick={()=>handleOpenFeedback(cls)}>{feedbackLocked(cls)?'查看反馈（已锁定）':cls.status==='scheduled'?'提交反馈':'编辑反馈'}</Button>
                    </div>
                  </CardContent>
                </Card>);
              })}
            </div>
          )}
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.4fr] gap-5">
          <section>
            <div className="flex items-center gap-2 mb-4">
              <div className="p-1.5 bg-blue-100 rounded-lg">
                <Calendar className="w-5 h-5 text-blue-600" />
              </div>
              <h2 className="text-lg font-bold text-gray-900">即将到来 <span className="text-gray-400 font-normal text-sm ml-1">({upcomingClasses.length})</span></h2>
            </div>
            
            {upcomingClasses.length > 0 ? (
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm whitespace-nowrap">
                    <thead className="bg-gray-50/80 border-b border-gray-100 text-gray-500 font-medium">
                      <tr>
                        <th className="px-5 py-3.5">日期/时间</th>
                        <th className="px-5 py-3.5">学生</th>
                        <th className="px-5 py-3.5">科目</th>
                        <th className="px-5 py-3.5">状态</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {upcomingClasses.map(cls => (
                        <tr key={cls.id} className="hover:bg-gray-50/50 transition-colors">
                          <td className="px-5 py-3 text-gray-800">
                            <div className="font-medium">{cls.date}</div>
                            <div className="text-xs text-gray-500 mt-0.5">{formatTime(cls.start_time)} - {formatTime(cls.end_time)}</div>
                          </td>
                          <td className="px-5 py-3 font-medium text-gray-700">{cls.student_name}</td>
                          <td className="px-5 py-3 text-gray-600">{cls.subject}</td>
                          <td className="px-5 py-3"><FeedbackBadge cls={cls} ignored={alertIgnores.overdueFeedback.has(Number(cls.id))} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ) : (
              <div className="text-sm text-gray-400 p-4 border border-dashed rounded-lg bg-gray-50 text-center">暂无即将到来的排课</div>
            )}
          </section>

          <section>
            <div className="flex items-center gap-2 mb-4">
              <div className="p-1.5 bg-gray-100 rounded-lg">
                <Clock className="w-5 h-5 text-gray-600" />
              </div>
              <h2 className="text-lg font-bold text-gray-900">历史记录 <span className="text-gray-400 font-normal text-sm ml-1">(最近20节)</span></h2>
            </div>
            
            {pastClasses.length > 0 ? (
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm whitespace-nowrap">
                    <thead className="bg-gray-50/80 border-b border-gray-100 text-gray-500 font-medium">
                      <tr>
                        <th className="px-5 py-3.5">日期/学生</th>
                        <th className="px-5 py-3.5">科目</th>
                        <th className="px-5 py-3.5">状态/反馈</th>
                        <th className="px-5 py-3.5">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {pastClasses.map(cls => (
                        <tr key={cls.id} className="hover:bg-gray-50/50 transition-colors">
                          <td className="px-5 py-3">
                            <div className="font-medium text-gray-800">{cls.student_name}</div>
                            <div className="text-xs text-gray-500 mt-0.5">{cls.date} · {formatTime(cls.start_time)}</div>
                          </td>
                          <td className="px-5 py-3 text-gray-600">{cls.subject}</td>
                          <td className="px-5 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={STATUS_VARIANTS[cls.status]}>{STATUS_LABELS[cls.status]}</Badge>
                              <FeedbackBadge cls={cls} ignored={alertIgnores.overdueFeedback.has(Number(cls.id))} />
                            </div>
                          </td>
                          <td className="px-5 py-3">
                            <button
                              onClick={() => handleOpenFeedback(cls)}
                              className="text-primary-600 hover:text-primary-800 hover:bg-primary-50 p-1.5 rounded transition-colors"
                              title={cls.status !== 'scheduled' ? '编辑反馈' : '填写反馈'}
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ) : (
              <div className="text-sm text-gray-400 p-4 border border-dashed rounded-lg bg-gray-50 text-center">暂无历史排课</div>
            )}
          </section>
        </div>
      </div>

      {/* 编辑反馈弹窗：对齐教师端简化（2026-12-22） */}
      {showFeedbackModal && selectedClass && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in">
          <Card className="w-full max-w-6xl max-h-[95vh] flex flex-col shadow-2xl border-0 overflow-hidden bg-slate-50">
            <CardHeader className="shrink-0 flex items-center gap-3 border-b border-gray-100 bg-white flex-wrap">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <FileText className="w-5 h-5 text-primary-600" />
                {selectedClass.status === 'scheduled' ? '提交反馈' : '编辑反馈'}
              </h2>
              <span className="text-xs text-gray-500">{selectedClass.student_name} · {teacher?.name || ''} · {selectedClass.date} {formatTime(selectedClass.start_time)}{durationLabel(selectedClass) ? ` · ${durationLabel(selectedClass)}` : ''}</span>
              <span className="text-[11px] font-bold text-amber-800 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-full">管理员代填</span>
              <Button variant="ghost" size="sm" onClick={() => setShowFeedbackModal(false)} className="w-8 h-8 p-0 rounded-full ml-auto">
                <XCircle className="w-5 h-5 text-gray-400" />
              </Button>
            </CardHeader>
            <div className="flex-1 overflow-y-auto p-4">
              <form id="feedbackForm" onSubmit={handleSubmitFeedback} className="space-y-3">
                <div className="bg-white border border-gray-200 rounded-xl p-3.5 shadow-sm">
                  <div className="font-bold text-gray-800 text-sm mb-2.5">课程信息 <span className="text-gray-400 font-medium text-xs">Lesson Info</span></div>
                  <div className="grid grid-cols-2 md:grid-cols-[110px_1.6fr_110px_90px_90px] gap-3">
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">Level</label>
                      <select value={feedbackForm.fb_lesson_level || ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, fb_lesson_level: e.target.value })} className="w-full px-2.5 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-primary-500">
                        <option value="">Select level</option>
                        {feedbackForm.fb_lesson_level && !['Pre-A1','A1','A2','B1','B2'].includes(feedbackForm.fb_lesson_level) && <option value={feedbackForm.fb_lesson_level}>{feedbackForm.fb_lesson_level}</option>}
                        {['Pre-A1','A1','A2','B1','B2'].map(l => <option key={l} value={l}>{l}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">教材 Textbook</label>
                      <select value={feedbackForm.textbook_code || ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, textbook_code: e.target.value })} className="w-full px-2.5 py-2 text-sm border border-gray-200 rounded-lg bg-white focus:ring-2 focus:ring-primary-500">
                        <option value="">未关联教材</option>
                        {feedbackForm.textbook_code && !textbooksList.some(t => (t.code || t.textbook_code) === feedbackForm.textbook_code) && <option value={feedbackForm.textbook_code}>{selectedClass.textbook_name || feedbackForm.textbook_code}</option>}
                        {textbooksList.map(t => { const code = t.code || t.textbook_code; if (!code) return null; return <option key={code} value={code}>{t.name || t.title || t.textbook_name || code}</option>; })}
                      </select>
                      {textbooksError && <p className="text-xs text-amber-600 mt-1">教材列表加载失败：{textbooksError}</p>}
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">Unit / Lesson</label>
                      <input type="number" min="1" value={feedbackForm.unit_number ?? ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, unit_number: e.target.value })} placeholder="Unit" className="w-full px-2.5 py-2 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary-500" />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">Page from</label>
                      <input type="number" min="1" value={feedbackForm.page_from ?? ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, page_from: e.target.value })} className="w-full px-2.5 py-2 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary-500" />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">Page to</label>
                      <input type="number" min="1" value={feedbackForm.page_to ?? ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, page_to: e.target.value })} className="w-full px-2.5 py-2 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary-500" />
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-gray-200 rounded-xl p-3.5 shadow-sm">
                  <div className="font-bold text-gray-800 text-sm mb-2.5">课堂内容 <span className="text-gray-400 font-medium text-xs">Lesson Content</span></div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {[['fb_vocab','词汇 Vocabulary'],['fb_patterns','句型 Sentence Patterns'],['fb_grammar','语法重点 Grammar Focus']].map(([key,label]) => (
                      <div key={key}>
                        <label className="block text-xs text-gray-500 mb-1">{label}</label>
                        <textarea value={feedbackForm[key] || ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, [key]: e.target.value })} rows={2} className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary-500" />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    { title: '发音纠正', en: 'Pronunciation', errors: pronErrors, add: addPronError, remove: removePronError, update: updatePronError, noErr: () => setPronErrors([{ wrong: 'No errors today', right: 'Perfect!' }]), wrongPh: '✗ 错误 (e.g. aple)', rightPh: '✓ 正确 (e.g. apple)' },
                    { title: '语法纠正', en: 'Grammar', errors: gramErrors, add: addGramError, remove: removeGramError, update: updateGramError, noErr: () => setGramErrors([{ wrong: 'No errors today', right: 'Good grammar!' }]), wrongPh: '✗ 错误句子', rightPh: '✓ 正确句子' },
                  ].map(block => (
                    <div key={block.title} className="bg-white border border-gray-200 rounded-xl p-3.5 shadow-sm">
                      <div className="flex items-center justify-between mb-2.5">
                        <div className="font-bold text-gray-800 text-sm">{block.title} <span className="text-gray-400 font-medium text-xs">{block.en}</span></div>
                        <div className="flex gap-1.5">
                          <Button type="button" variant="outline" size="sm" onClick={block.noErr} className="h-7 text-xs py-0 text-emerald-700 bg-emerald-50 border-emerald-200">今日无错误</Button>
                          <Button type="button" variant="outline" size="sm" onClick={block.add} className="h-7 text-xs py-0"><Plus className="w-3 h-3 mr-1" />添加</Button>
                        </div>
                      </div>
                      <div className="space-y-2">
                        {block.errors.map((err, i) => (
                          <div key={i} className="flex items-center gap-1.5">
                            <input type="text" value={err.wrong} onChange={(e) => block.update(i, 'wrong', e.target.value)} placeholder={block.wrongPh} className="flex-1 min-w-0 px-2.5 py-1.5 text-sm border border-danger-200 bg-danger-50 text-danger-900 rounded-lg focus:ring-2 focus:ring-danger-500" />
                            <span className="text-gray-400 text-xs">→</span>
                            <input type="text" value={err.right} onChange={(e) => block.update(i, 'right', e.target.value)} placeholder={block.rightPh} className="flex-1 min-w-0 px-2.5 py-1.5 text-sm border border-success-200 bg-success-50 text-success-900 rounded-lg focus:ring-2 focus:ring-success-500" />
                            <button type="button" onClick={() => block.remove(i)} className="text-gray-400 hover:text-danger-500 p-1 shrink-0"><Trash2 className="w-4 h-4" /></button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="bg-white border border-purple-200 rounded-xl p-3.5 shadow-sm">
                  <div className="flex items-center justify-between mb-2.5">
                    <div className="font-bold text-gray-800 text-sm">五维评级 <span className="text-gray-400 font-medium text-xs">5-Dimension Rating</span></div>
                    <span className="text-[10px] text-purple-700 bg-purple-100 font-bold px-2 py-0.5 rounded-full">Internal Only · 家长不可见</span>
                  </div>
                  {feedbackForm.status === 'absent' && <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-2.5">已选学生缺席：五维评分与综合评语免填，可直接提交。</p>}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                    {[
                      { key: 'fb_score_phonics', label: '自然拼读与发音' },
                      { key: 'fb_score_vocab', label: '词汇掌握' },
                      { key: 'fb_score_speaking', label: '自发表达' },
                      { key: 'fb_score_listening', label: '听力理解' },
                      { key: 'fb_score_engagement', label: '课堂参与' },
                    ].map(dim => {
                      const curScore = feedbackForm[dim.key] ?? 0;
                      return (
                        <div key={dim.key} className="flex items-center justify-between px-2.5 py-1 border border-purple-100 rounded-lg">
                          <span className="text-xs font-semibold text-gray-700">{dim.label}</span>
                          <div className="flex items-center gap-0.5 select-none">
                            {[1,2,3,4,5].map(star => (
                              <button key={star} type="button" aria-label={`${dim.label} ${star}星`} onClick={() => setFeedbackForm({ ...feedbackForm, [dim.key]: star })} className={`text-lg leading-none transition-colors ${star <= curScore ? 'text-amber-400 hover:text-amber-500' : 'text-gray-200 hover:text-gray-300'}`}>★</button>
                            ))}
                            {!curScore && <span className="text-xs font-bold text-rose-500 ml-1">未评</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="bg-white border border-gray-200 rounded-xl p-3.5 shadow-sm">
                  <div className="font-bold text-gray-800 text-sm mb-2.5">总结 <span className="text-gray-400 font-medium text-xs">Summary</span></div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">综合评语 Teacher's Feedback <span className="text-rose-600 font-bold">*</span></label>
                      <textarea value={feedbackForm.fb_teacher_message || ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, fb_teacher_message: e.target.value })} rows={3} placeholder="肯定表现 → 具体亮点 → 提升建议" className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary-500" />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">课后作业 Homework</label>
                      <textarea value={feedbackForm.fb_homework || ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, fb_homework: e.target.value })} rows={3} placeholder="选填" className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary-500" />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="bg-white border border-gray-200 rounded-xl p-3.5 shadow-sm">
                    <div className="font-bold text-gray-800 text-sm mb-2.5">下节课预告 <span className="text-gray-400 font-medium text-xs">Next Lesson</span></div>
                    <textarea value={feedbackForm.fb_next_preview || ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, fb_next_preview: e.target.value })} rows={2} placeholder="选填，家长课前可见" className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary-500" />
                  </div>
                  <div className="bg-white border border-gray-200 rounded-xl p-3.5 shadow-sm">
                    <div className="font-bold text-gray-800 text-sm mb-2.5">课堂录播 <span className="text-gray-400 font-medium text-xs">Recording</span></div>
                    <textarea value={feedbackForm.fb_recording || ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, fb_recording: e.target.value })} rows={2} placeholder="粘贴录播链接或通知全文，选填" className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:ring-2 focus:ring-primary-500" />
                  </div>
                </div>
              </form>
            </div>

            <div className="shrink-0 p-4 border-t border-gray-100 bg-white">
              {feedbackLocked(selectedClass) && <p className="mb-3 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">该课反馈提交已超过 {FEEDBACK_LOCK_DAYS} 天，已锁定只读，不能修改。</p>}
              {(selectedClass.notes || selectedClass.internal_notes) && <p className="mb-3 text-sm text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">内部备注（仅管理员可见）：{selectedClass.internal_notes || selectedClass.notes}</p>}
              {feedbackError && <p className="mb-3 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{feedbackError}</p>}
              <div className="flex items-center gap-3 flex-wrap">
                {(selectedClass.status === 'scheduled' || selectedClass.status === 'in_progress') && (
                  <select value={feedbackForm.status || ''} onChange={(e) => setFeedbackForm({ ...feedbackForm, status: e.target.value })} className="w-full sm:w-auto sm:min-w-[230px] px-3 py-2 border border-primary-200 rounded-lg bg-white focus:ring-2 focus:ring-primary-500 text-sm font-medium">
                    <option value="">完课确认：请选择…</option>
                    <option value="completed">✅ 已完成（扣课时）</option>
                    <option value="absent">❌ 学生缺席（不扣）</option>
                    <option value="cancelled">🚫 已取消（不扣）</option>
                  </select>
                )}
                <span className="flex-1" />
                <Button type="button" variant="outline" onClick={() => setShowFeedbackModal(false)}>取消</Button>
                <Button type="submit" variant="primary" form="feedbackForm" disabled={submittingFeedback || feedbackLocked(selectedClass)}>
                  {submittingFeedback ? '提交中...' : (selectedClass.status !== 'scheduled' ? '保存修改' : '提交反馈')}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
