// 排课共享口径（2026-12-21 Roger 拍板）：
// 时长只许 25/50/60 分钟；缺席不扣时；余额不足可排（后端 warning 警告）；
// 21:00 是最晚开始时间（21:00 可开始，21:05 不可），开始不早于 08:00。
export const ALLOWED_DURATIONS = [25, 50, 60];
export const DAY_START_MIN = 8 * 60; // 08:00
export const DAY_LAST_START_MIN = 21 * 60; // 21:00 最晚开始
// 终态：只读，不可再编辑/快捷动作（更正走后端更正流程，前端不复活）
export const TERMINAL_STATUSES = ['completed', 'cancelled', 'absent'];
export const isTerminalStatus = (status) => TERMINAL_STATUSES.includes(status);
// 可快捷动作（取消/缺课/完课）的状态
// in_progress 同样可完课/取消/缺课（后端状态机 in_progress->completed/cancelled/absent）
export const isActionableStatus = (status) => status === 'scheduled' || status === 'in_progress' || status === 'pending' || !status;

// 本地时区日期键 YYYY-MM-DD（禁用 toISOString 的 UTC，凌晨会偏一天）
export function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
export const todayLocalKey = () => localDateKey(new Date());

// 真实日历日期校验：拒绝 2026-02-30 这类不存在的日期
export function isValidDateKey(key) {
  if (typeof key !== 'string') return false;
  const m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const [, y, mo, d] = m.map(Number);
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
}

// 'HH:MM'（可带秒）→ 分钟数；非法返回 null
export function timeToMinutes(t) {
  if (typeof t !== 'string') return null;
  const m = t.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function minutesToTime(total) {
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function endTimeOf(startTime, duration) {
  const s = timeToMinutes(startTime);
  if (s === null) return '';
  return minutesToTime(s + (Number(duration) || 0));
}

// 存量课时长归一到允许档位（编辑旧课时用）：≤35→25，>55→60，其余→50
export function normalizeDuration(duration) {
  const d = Number(duration);
  if (ALLOWED_DURATIONS.includes(d)) return d;
  if (!d || d <= 0) return 50;
  if (d <= 35) return 25;
  if (d > 55) return 60;
  return 50;
}

// 时间窗校验，返回错误文案或 ''（通过）
export function validateScheduleWindow({ date, time, duration }) {
  if (!isValidDateKey(date)) return '日期无效，请选择真实存在的日期';
  const start = timeToMinutes(time);
  if (start === null) return '开始时间无效';
  if (!ALLOWED_DURATIONS.includes(Number(duration))) return '时长只可选 25 / 50 / 60 分钟';
  if (start < DAY_START_MIN) return '开始时间不能早于 08:00';
  if (start > DAY_LAST_START_MIN) return '21:00 是最晚开始时间，请提前排课';
  return '';
}

// 课的占用区间（分钟）；无开始时间返回 null，结束缺失时按时长/50 分钟推
export function classInterval(cls) {
  const start = timeToMinutes(cls?.start_time);
  if (start === null) return null;
  let end = timeToMinutes(cls?.end_time);
  if (end === null || end <= start) {
    const d = Number(cls?.duration);
    end = start + (ALLOWED_DURATIONS.includes(d) ? d : 50);
  }
  return { start, end };
}

// 占用判定：已取消/已缺席不占位，其余状态（含已完成）占位
export const occupiesSlot = (cls) => cls && cls.status !== 'cancelled' && cls.status !== 'absent';

// 双维冲突查找：教师 + 学生，区间重叠（贴边不算冲突）
export function findConflicts(schedules, { date, time, duration, teacherId, studentId, excludeId } = {}) {
  const start = timeToMinutes(time);
  const result = { teacher: [], student: [] };
  if (start === null || !isValidDateKey(date)) return result;
  const end = start + (Number(duration) || 50);
  (schedules || []).forEach((s) => {
    if (!occupiesSlot(s) || s.date !== date) return;
    if (excludeId != null && String(s.id) === String(excludeId)) return;
    const iv = classInterval(s);
    if (!iv) return;
    if (!(start < iv.end && end > iv.start)) return;
    if (teacherId != null && teacherId !== '' && String(s.teacher_id) === String(teacherId)) result.teacher.push(s);
    if (studentId != null && studentId !== '' && String(s.student_id) === String(studentId)) result.student.push(s);
  });
  return result;
}

export const hasAnyConflict = (c) => !!(c && (c.teacher?.length || c.student?.length));

// 周历格子标红：同日同教师或同学生区间重叠的课 id 集合
export function conflictClassIds(schedules) {
  const ids = new Set();
  const list = (schedules || []).filter((s) => occupiesSlot(s) && isValidDateKey(s.date) && classInterval(s));
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      if (a.date !== b.date) continue;
      if (String(a.teacher_id) !== String(b.teacher_id) && String(a.student_id) !== String(b.student_id)) continue;
      const ia = classInterval(a);
      const ib = classInterval(b);
      if (ia.start < ib.end && ib.start < ia.end) {
        ids.add(a.id);
        ids.add(b.id);
      }
    }
  }
  return ids;
}

// 窗口外异常：日期缺失/非法，或在展示范围内但开始时间缺失/早于08:00/晚于21:00
export function isAnomalyClass(cls, rangeStartKey, rangeEndKey) {
  if (!isValidDateKey(cls?.date)) return true;
  if (rangeStartKey && (cls.date < rangeStartKey || cls.date > rangeEndKey)) return false;
  const start = timeToMinutes(cls?.start_time);
  return start === null || start < DAY_START_MIN || start > DAY_LAST_START_MIN;
}

// 后端契约：409 SCHEDULE_CONFLICT，error.details[0].conflicts[] 每项
// {class_id, conflict_types:['teacher'|'student'], student_id, teacher_id, date, start_time, end_time, status}。
// 教师停用/学员非 active 同为 409 且 admin force 可越，一并进 force 确认流；
// 未来课/无反馈等不可 force 的 409 返回 null，交页面按 code 展示，不误导勾 force。
const FORCEABLE_CODES = ['SCHEDULE_CONFLICT', 'TEACHER_INACTIVE', 'STUDENT_NOT_ACTIVE'];
export function extractConflictError(err) {
  const code = err?.code || '';
  const raw = err?.conflicts
    || err?.data?.error?.conflicts
    || err?.data?.conflicts
    || err?.error?.conflicts
    || (Array.isArray(err?.details) ? err.details.flatMap((d) => d?.conflicts || []) : null)
    || [];
  const list = Array.isArray(raw) ? raw : [];
  const isConflict = FORCEABLE_CODES.includes(code) || list.length > 0
    || (err?.status === 409 && /冲突/.test(err?.message || ''));
  if (!isConflict) return null;
  // 归一：class_id -> id（列表 key/展示），conflict_types 数组拆教师/学生维
  const all = list.map((c) => ({ ...c, id: c?.id ?? c?.class_id }));
  const typesOf = (c) => (Array.isArray(c?.conflict_types) ? c.conflict_types
    : [c?.conflict_type || c?.type].filter(Boolean));
  return {
    teacher: all.filter((c) => typesOf(c).includes('teacher')),
    student: all.filter((c) => typesOf(c).includes('student')),
    all,
    message: err?.message || '时间冲突',
  };
}

// 完课/状态动作 409 展示文案：未来课、反馈门槛按 code 给明确指引，其余透传后端 message
export function classActionErrorMessage(err) {
  if (err?.code === 'CLASS_IN_FUTURE') return '未来课程不可完课（上课时间未到）';
  if (err?.code === 'FEEDBACK_REQUIRED') return '完课前须先填写课后反馈（教师在反馈表单里可同单完课）';
  return err?.message || '操作失败';
}

// 后端契约：余额不足可排，响应带 warning 字段（字符串或 {message} 或数组）
export function extractWarning(result) {
  const w = result?.warning ?? result?.data?.warning ?? result?.warnings ?? null;
  if (!w) return '';
  if (typeof w === 'string') return w;
  if (Array.isArray(w)) return w.map((x) => (typeof x === 'string' ? x : x?.message || '')).filter(Boolean).join('；');
  return w.message || w.code || '';
}
