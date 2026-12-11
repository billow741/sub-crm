import { useState, useEffect } from 'react';
import { BookOpen, Loader2, Plus, X } from 'lucide-react';
import { companionAssignmentOps } from '../store/api';
import { Card } from './ui/Card';

// 学伴二期④：老师作业布置进 App（指定生词/句型/绘本标题），完成状态回流只读展示
const STATUS_LABELS = { pending: '待完成', completed: '已完成', cancelled: '已撤下' };

function splitWords(raw) {
  return raw.split(/[\s,，、;；]+/).map((w) => w.trim()).filter(Boolean);
}

function splitLines(raw) {
  return raw.split(/[\r\n]+/).map((w) => w.trim()).filter(Boolean);
}

export default function CompanionAssignmentsCard({ studentId, className = '' }) {
  const [reloadKey, setReloadKey] = useState(0);
  const [result, setResult] = useState({ key: null, assignments: null, error: '' });
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState({ title: '', vocab: '', patterns: '', readingTitle: '', dueDate: '' });

  const requestKey = `${studentId}:${reloadKey}`;

  useEffect(() => {
    if (!studentId) return undefined;
    let cancelled = false;
    companionAssignmentOps
      .list(studentId)
      .then((data) => {
        if (!cancelled) setResult({ key: requestKey, assignments: data?.assignments || [], error: '' });
      })
      .catch((err) => {
        if (!cancelled) {
          setResult({ key: requestKey, assignments: null, error: err?.message || '作业列表加载失败' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [studentId, requestKey]);

  const loading = result.key !== requestKey;
  const assignments = loading ? null : result.assignments;
  const error = loading ? '' : result.error;

  const handleCreate = async () => {
    const vocab = splitWords(form.vocab);
    const patterns = splitLines(form.patterns);
    const readingTitle = form.readingTitle.trim();
    if (vocab.length === 0 && patterns.length === 0 && !readingTitle) {
      setFormError('生词、句型、绘本标题至少填一项');
      return;
    }
    setSubmitting(true);
    setFormError('');
    try {
      await companionAssignmentOps.create({
        student_id: studentId,
        title: form.title.trim() || undefined,
        items: { vocab, patterns, reading_title: readingTitle || null },
        due_date: form.dueDate || null,
      });
      setForm({ title: '', vocab: '', patterns: '', readingTitle: '', dueDate: '' });
      setShowForm(false);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setFormError(err?.message || '布置失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (assignmentId) => {
    try {
      await companionAssignmentOps.cancel(assignmentId);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setFormError(err?.message || '撤下失败，请重试');
    }
  };

  const inputClass =
    'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-primary-400';

  return (
    <Card className={`p-6 ${className}`} data-testid="companion-assignments-card">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary-50 border border-primary-100 flex items-center justify-center shrink-0 text-primary-600">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-bold text-gray-900 text-base">老师作业（学伴）</h3>
            <p className="text-sm text-gray-500 mt-0.5">
              布置指定生词/句型/绘本到 App，学员完成后自动回流状态
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="flex items-center gap-1 px-3 py-2 text-sm font-medium text-white bg-primary-600 rounded-lg hover:bg-primary-700 shrink-0"
        >
          {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {showForm ? '收起' : '布置作业'}
        </button>
      </div>

      {showForm && (
        <div className="mt-4 space-y-3 bg-gray-50/80 rounded-xl p-4 border border-gray-100">
          <input
            className={inputClass}
            placeholder="作业标题（可选，如：Unit 3 生词巩固）"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <input
            className={inputClass}
            placeholder="指定生词（空格或逗号分隔，如 apple banana）"
            value={form.vocab}
            onChange={(e) => setForm({ ...form, vocab: e.target.value })}
          />
          <textarea
            className={inputClass}
            rows={2}
            placeholder="指定句型（每行一句）"
            value={form.patterns}
            onChange={(e) => setForm({ ...form, patterns: e.target.value })}
          />
          <div className="flex gap-3">
            <input
              className={inputClass}
              placeholder="绘本标题（可选）"
              value={form.readingTitle}
              onChange={(e) => setForm({ ...form, readingTitle: e.target.value })}
            />
            <input
              type="date"
              className={`${inputClass} max-w-[180px]`}
              value={form.dueDate}
              onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
            />
          </div>
          {formError && (
            <p className="text-sm text-danger-600 font-medium" role="alert">{formError}</p>
          )}
          <button
            type="button"
            disabled={submitting}
            onClick={handleCreate}
            className="px-4 py-2 text-sm font-medium text-white bg-primary-600 rounded-lg hover:bg-primary-700 disabled:opacity-50"
          >
            {submitting ? '布置中...' : '布置到 App'}
          </button>
        </div>
      )}

      {loading && (
        <p className="mt-4 flex items-center gap-2 text-sm text-gray-500">
          <Loader2 className="w-4 h-4 animate-spin" /> 加载中...
        </p>
      )}

      {!loading && error && (
        <p className="mt-4 text-sm text-danger-600 font-medium" role="alert">{error}</p>
      )}

      {!loading && !error && assignments && assignments.length === 0 && (
        <p className="mt-4 text-sm text-gray-500" data-testid="companion-assignments-empty">
          暂无作业（点「布置作业」给学员布置第一份）
        </p>
      )}

      {!loading && !error && assignments && assignments.length > 0 && (
        <div className="mt-4 space-y-2">
          {assignments.map((a) => (
            <div
              key={a.id}
              className="flex items-start justify-between gap-3 bg-gray-50/80 rounded-xl p-3 border border-gray-100"
            >
              <div className="text-sm text-gray-700 min-w-0">
                <div className="font-medium text-gray-900">
                  {a.title}
                  <span className="ml-2 text-xs px-2 py-0.5 rounded-full bg-primary-50 border border-primary-100 text-primary-600">
                    {STATUS_LABELS[a.status] || a.status}
                  </span>
                  {a.due_date && <span className="ml-2 text-xs text-gray-400">截止 {a.due_date}</span>}
                </div>
                <div className="mt-1 text-gray-500 break-words">
                  {a.items?.vocab?.length > 0 && <span>生词：{a.items.vocab.join('、')} </span>}
                  {a.items?.patterns?.length > 0 && <span>句型：{a.items.patterns.join(' / ')} </span>}
                  {a.items?.reading_title && <span>绘本：《{a.items.reading_title}》</span>}
                </div>
                {a.status === 'completed' && a.completed_at && (
                  <div className="mt-1 text-xs text-success-600">完成于 {a.completed_at}</div>
                )}
              </div>
              {a.status === 'pending' && (
                <button
                  type="button"
                  onClick={() => handleCancel(a.id)}
                  className="text-sm text-gray-400 hover:text-danger-600 shrink-0"
                >
                  撤下
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
