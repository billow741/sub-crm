import { useState, useEffect } from 'react';
import { BookOpen, Loader2 } from 'lucide-react';
import { companionPracticeOps } from '../store/api';
import { Card } from './ui/Card';

// 学伴二期阶段1：课后练习回流只读展示（最近一次 + 近 7 天，原始分聚合）
function pct(rate) {
  if (rate === null || rate === undefined) return '—';
  return `${Math.round(rate * 100)}%`;
}

function score(v) {
  if (v === null || v === undefined) return '—';
  return `${Math.round(v * 10) / 10}`;
}

export default function CompanionPracticeCard({ studentId, className = '' }) {
  // 以 result.studentId 派生 loading，避免 effect 内同步 setState
  const [result, setResult] = useState({ studentId: null, summary: null, error: '' });

  useEffect(() => {
    if (!studentId) return undefined;
    let cancelled = false;
    companionPracticeOps
      .getSummary(studentId)
      .then((data) => {
        if (!cancelled) setResult({ studentId, summary: data, error: '' });
      })
      .catch((err) => {
        if (!cancelled) {
          setResult({ studentId, summary: null, error: err?.message || '练习记录加载失败' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [studentId]);

  const loading = result.studentId !== studentId;
  const summary = loading ? null : result.summary;
  const error = loading ? '' : result.error;

  const latest = summary?.latest || null;
  const last7 = summary?.last7 || null;
  const correction = summary?.correction || null;
  const reading = summary?.reading || null;
  const hasCorrection = (correction?.total ?? 0) > 0;
  const pendingReview = correction?.pending_review || [];
  const recentReading = reading?.recent || [];

  return (
    <Card className={`p-6 ${className}`} data-testid="companion-practice-card">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-primary-50 border border-primary-100 flex items-center justify-center shrink-0 text-primary-600">
          <BookOpen className="w-5 h-5" />
        </div>
        <div>
          <h3 className="font-bold text-gray-900 text-base">课后练习（学伴回流）</h3>
          <p className="text-sm text-gray-500 mt-0.5">
            学员在 App 完成课后生词/句型跟读后自动回流，只读展示
          </p>
        </div>
      </div>

      {loading && (
        <p className="mt-4 flex items-center gap-2 text-sm text-gray-500">
          <Loader2 className="w-4 h-4 animate-spin" /> 加载中...
        </p>
      )}

      {!loading && error && (
        <p className="mt-4 text-sm text-danger-600 font-medium" role="alert">
          {error}
        </p>
      )}

      {!loading && !error && !latest && !hasCorrection && recentReading.length === 0 && (
        <p className="mt-4 text-sm text-gray-500" data-testid="companion-practice-empty">
          暂无练习回流记录（学员绑定 App 并完成课后练习后显示）
        </p>
      )}

      {!loading && !error && latest && (
        <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-gray-50/80 rounded-xl p-4 border border-gray-100">
            <div className="text-sm text-gray-500 mb-2">
              最近一次 · <span className="font-medium text-gray-700">{latest.practice_date}</span>
            </div>
            <div className="space-y-1 text-sm text-gray-700">
              <div>生词跟读：{latest.vocab_done}/{latest.vocab_total}</div>
              <div>句型跟读：{latest.pattern_done}/{latest.pattern_total}</div>
              <div>达标率：{pct(latest.pass_rate)} · 原始分均分：{score(latest.raw_avg_score)}</div>
            </div>
          </div>
          <div className="bg-primary-50/50 rounded-xl p-4 border border-primary-100">
            <div className="text-sm text-primary-600/80 mb-2">
              近 7 天（{last7?.from} ~ {last7?.to}）
            </div>
            <div className="space-y-1 text-sm text-gray-700">
              <div>练习 {last7?.days ?? 0} 天 · 完成率 {pct(last7?.completion_rate)}</div>
              <div>
                生词 {last7?.vocab_done ?? 0}/{last7?.vocab_total ?? 0} · 句型{' '}
                {last7?.pattern_done ?? 0}/{last7?.pattern_total ?? 0}
              </div>
              <div>平均达标率：{pct(last7?.avg_pass_rate)} · 平均原始分：{score(last7?.avg_raw_score)}</div>
            </div>
          </div>
        </div>
      )}

      {!loading && !error && hasCorrection && (
        <div className="mt-4 bg-gray-50/80 rounded-xl p-4 border border-gray-100" data-testid="companion-correction">
          <div className="text-sm text-gray-500 mb-2">
            纠音词达标 · <span className="font-medium text-gray-700">{correction.latest_date}</span>
            <span className="ml-2">达标 {correction.passed_count}/{correction.total}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {correction.words.map((w) => (
              <span
                key={w.word}
                className={`text-xs px-2 py-1 rounded-full border ${
                  w.passed
                    ? 'bg-success-50 border-success-100 text-success-600'
                    : 'bg-danger-50 border-danger-200 text-danger-600'
                }`}
              >
                {w.word}
                {w.best_score !== null && w.best_score !== undefined ? ` ${score(w.best_score)}` : ''}
                {w.passed ? ' ✓' : ' 待复查'}
              </span>
            ))}
          </div>
          {pendingReview.length > 0 && (
            <p className="mt-2 text-sm text-danger-600">
              待复查清单（下节课重点）：{pendingReview.map((w) => w.word).join('、')}
            </p>
          )}
        </div>
      )}

      {!loading && !error && recentReading.length > 0 && (
        <div className="mt-4 bg-primary-50/50 rounded-xl p-4 border border-primary-100" data-testid="companion-reading">
          <div className="text-sm text-primary-600/80 mb-2">最近阅读（绘本回流）</div>
          <div className="space-y-1 text-sm text-gray-700">
            {recentReading.map((r, idx) => (
              <div key={`${r.book_id || r.book_title}-${r.practice_date}-${idx}`}>
                {r.practice_date} · {r.book_title || r.book_id || '绘本'}
                {r.completed ? ' · 已读完' : ' · 阅读中'}
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}
