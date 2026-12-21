import { todayLocalKey } from './schedule';

// 已反馈统一口径（与后端 domain/feedback.ts 一致，2026-12-16 欠反馈 203 误算修复）：
// 历史反馈有多代字段写法（旧版 content/homework、教师表单 fb_*、五维评分），
// 体验课另有 assessments 评估报告；任一有实质内容即已反馈/已报告。
// fb_lesson_level/fb_unit/fb_lesson 只是进度元数据、notes 是排课备注，单独出现不算。
const TEXT_FIELDS = [
  'content', 'homework',
  'fb_vocab', 'fb_patterns', 'fb_grammar',
  'fb_pronunciation_errors', 'fb_grammar_errors',
  'fb_teacher_message', 'fb_homework', 'fb_next_preview',
  'fb_recording', 'fb_recording_r2_key',
];
const SCORE_FIELDS = [
  'fb_score_phonics', 'fb_score_vocab', 'fb_score_speaking',
  'fb_score_listening', 'fb_score_engagement',
];

// 五维评分展示口径（三处共用：Classes / StudentDetail / 家长端文案一致）。
// value 为 null 表示未评级，展示层须显「未评级」，不得编 0 星/5 星。
export const SCORE_DIMS = [
  { key: 'fb_score_phonics', icon: '🔤', label: '自然拼读与发音' },
  { key: 'fb_score_vocab', icon: '📚', label: '词汇掌握' },
  { key: 'fb_score_speaking', icon: '🗣️', label: '开口表达' },
  { key: 'fb_score_listening', icon: '🎧', label: '听力理解' },
  { key: 'fb_score_engagement', icon: '🌟', label: '课堂参与' },
];
export function scoreList(cls) {
  return SCORE_DIMS.map((d) => {
    const n = Number(cls?.[d.key]);
    return { ...d, value: Number.isFinite(n) && n > 0 ? Math.min(5, n) : null };
  });
}
export function hasAnyScore(cls) {
  return scoreList(cls).some((d) => d.value != null);
}

const meaningfulText = (v) => {
  const s = String(v ?? '').trim();
  return s !== '' && s !== '[]' && s !== '{}' && s.toLowerCase() !== 'null';
};

// hasAssessment：该课在 assessments 里有评估报告（调用方传 boolean 或 class_id 集合）
export function hasFeedback(cls, hasAssessment = false) {
  if (!cls) return false;
  // 后端 feedback_filled 已含评估报告判定；本地字段再算一遍，旧后端误报 false 时也能纠正
  if (cls.feedback_filled === true || hasAssessment || cls.fb_submitted_at) return true;
  if (TEXT_FIELDS.some((f) => meaningfulText(cls[f]))) return true;
  return SCORE_FIELDS.some((f) => Number(cls[f]) > 0);
}

// 行内「查看反馈」按钮口径：有反馈正文类字段（评分/录音单独不算正文）
export function hasFeedbackBody(cls) {
  if (!cls) return false;
  return TEXT_FIELDS.some((f) => meaningfulText(cls[f]));
}

// ── 欠反馈统一口径（与后端 domain/feedback.ts 严格一致，2026-12-21 修复）──
// 已反馈 = 五维齐（1-5）+ fb 正文，或已发布且有内容的评估。
// 旧字段 content/homework、fb_submitted_at、一维评分、录音、草稿评估都不算。
// 后端 feedback_filled 已按此判定（含评估），有则直接采信。
const FB_BODY_FIELDS = [
  'fb_vocab', 'fb_patterns', 'fb_grammar',
  'fb_pronunciation_errors', 'fb_grammar_errors',
  'fb_teacher_message', 'fb_homework', 'fb_next_preview',
];
const ASSESSMENT_BODY_FIELDS = [
  'listening_conversation', 'listening_key_info', 'listening_comments',
  'speaking_pronunciation', 'speaking_communication', 'speaking_comments',
  'reading_vocabulary', 'reading_comprehension', 'reading_comments',
  'writing_spelling', 'writing_sentences', 'writing_comments',
  'classroom_participation', 'classroom_focus', 'classroom_interaction',
  'classroom_comments', 'strengths', 'improvements', 'teacher_message',
];
export function feedbackComplete(cls, assessment = null) {
  if (!cls) return false;
  if (typeof cls.feedback_filled === 'boolean') return cls.feedback_filled;
  const scoresOk = SCORE_FIELDS.every((f) => {
    const n = Number(cls[f]);
    return Number.isInteger(n) && n >= 1 && n <= 5;
  });
  if (scoresOk && FB_BODY_FIELDS.some((f) => meaningfulText(cls[f]))) return true;
  return !!assessment && typeof assessment === 'object'
    && assessment.status === 'published'
    && ASSESSMENT_BODY_FIELDS.some((f) => meaningfulText(assessment[f]));
}

// 已完成 + 日期 < 今天（本地时区）+ 反馈未完整 = 欠反馈；已忽略单独一态不计数。
export function feedbackState(cls, { today = todayLocalKey(), hasAssessment = false, assessment = null, ignored = false } = {}) {
  if (!cls || cls.status !== 'completed') return 'none';
  if (feedbackComplete(cls, assessment ?? (hasAssessment && typeof hasAssessment === 'object' ? hasAssessment : null))) return 'done';
  if (String(cls.date) >= today) return 'pending'; // 今天及未来的已完课不算欠
  return ignored ? 'ignored' : 'missing';
}

export function isMissingFeedback(cls, opts = {}) {
  return feedbackState(cls, opts) === 'missing';
}
