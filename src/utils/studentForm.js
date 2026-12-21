// 学生表单统一口径（列表新增/编辑 与 详情编辑共用，审核 A+B 2026-12-21）
// 性别编码统一 male/female/secret；历史中文值读入时归一，写出只写编码。
export const GENDER_OPTIONS = [
  { value: 'male', label: '男' },
  { value: 'female', label: '女' },
  { value: 'secret', label: '保密' },
];

export function normalizeGender(gender) {
  if (!gender) return '';
  const g = String(gender).trim();
  if (g === '男' || g.toLowerCase() === 'male') return 'male';
  if (g === '女' || g.toLowerCase() === 'female') return 'female';
  if (g === '保密' || g.toLowerCase() === 'secret') return 'secret';
  return g; // 未知原值保留，表单里显式标未知，不静默丢弃
}

export function genderLabel(gender) {
  const n = normalizeGender(gender);
  const hit = GENDER_OPTIONS.find((o) => o.value === n);
  return hit ? hit.label : (gender ? String(gender) : '');
}

export const STUDENT_STATUS_OPTIONS = [
  { value: 'active', label: '学习中' },
  { value: 'inactive', label: '已暂停' },
  { value: 'graduated', label: '已结课' },
];

// 未知状态不掩盖成「已结课」，原样标出便于发现脏数据
export function studentStatusLabel(status) {
  const hit = STUDENT_STATUS_OPTIONS.find((o) => o.value === status);
  if (hit) return hit.label;
  return status ? `未知状态（${status}）` : '未知状态（未填写）';
}

export function isKnownStudentStatus(status) {
  return STUDENT_STATUS_OPTIONS.some((o) => o.value === status);
}

// 两表单同一套校验：姓名必填、英文名选填、年龄 1-99 整数、邮箱/电话格式、状态枚举
export function validateStudentForm(form) {
  if (!String(form.name || '').trim()) return '姓名必填';
  if (form.age !== '' && form.age !== null && form.age !== undefined) {
    const age = Number(form.age);
    if (!Number.isInteger(age) || age < 1 || age > 99) return '年龄须为 1-99 的整数';
  }
  if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(form.email).trim())) return '邮箱格式不正确';
  if (form.phone && !/^[+\d][\d\s-]{4,19}$/.test(String(form.phone).trim())) return '电话格式不正确';
  if (form.parent_phone && !/^[+\d][\d\s-]{4,19}$/.test(String(form.parent_phone).trim())) return '家长电话格式不正确';
  if (form.birth_date) {
    const bd = String(form.birth_date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bd) || Number.isNaN(Date.parse(bd))) return '出生日期格式不正确';
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
    if (bd > today) return '出生日期不能是未来日期';
  }
  const tz = form.timezone === '__custom' ? String(form.timezone_custom || '').trim() : String(form.timezone || '').trim();
  if (form.timezone === '__custom' && !tz) return '请填写自定义时区';
  if (tz) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); }
    catch { return `时区「${tz}」无效，请用 IANA 名称（如 Asia/Shanghai）`; }
  }
  if (form.status && !isKnownStudentStatus(form.status)) return `状态「${form.status}」不在已知枚举内，请先确认后再保存`;
  const g = normalizeGender(form.gender);
  if (g && !GENDER_OPTIONS.some((o) => o.value === g)) return `性别「${form.gender}」不在已知编码内，请重新选择`;
  return '';
}

const round2 = (n) => Math.round(n * 100) / 100;

// 双池剩余口径：个人预付池 + 机构分配池；低课时边界统一 ≤3（含 0 与负数）
export const LOW_HOURS_THRESHOLD = 3;

export function personalRemaining(student) {
  if (!student) return 0;
  if (student.remaining_hours !== undefined && student.remaining_hours !== null) {
    return round2(parseFloat(student.remaining_hours) || 0);
  }
  const total = parseFloat(student.total_hours ?? student.package_summary?.total_hours) || 0;
  const used = parseFloat(student.used_hours ?? student.package_summary?.used_hours) || 0;
  return round2(total - used);
}

// 机构池字段缺失返回 null（未知），不编 0 冒充真实余额
export function orgRemaining(student) {
  if (!student || student.org_remaining_hours === undefined || student.org_remaining_hours === null) return null;
  return round2(parseFloat(student.org_remaining_hours) || 0);
}

export function totalRemainingHours(student) {
  return round2(personalRemaining(student) + (orgRemaining(student) ?? 0));
}

export function isLowHours(student) {
  return totalRemainingHours(student) <= LOW_HOURS_THRESHOLD;
}

// ===== 后端 A+B 新错误码接线（2026-12-21）：删除预检 blockers / 软查重 / 状态流转 409 =====
// 删除预检 409：error.details[0].blockers 明细（api.js 已透传 err.blockers/err.details）
export function errorBlockers(err) {
  if (Array.isArray(err?.blockers) && err.blockers.length) return err.blockers;
  const details = Array.isArray(err?.details) ? err.details : [];
  return details.flatMap((d) => (Array.isArray(d?.blockers) ? d.blockers : []));
}

const BLOCKER_LABELS = {
  classes: '上课记录', class_records: '上课记录', future_classes: '未来已排课程',
  scheduled_classes: '未来已排课程', completed_classes: '已完成课程',
  payments: '付款记录', packages: '课时包', hours: '剩余课时', balance: '剩余余额',
  personal_hours: '个人池剩余课时', org_hours: '机构池剩余课时',
  bindings: '账号绑定', parent_bindings: '家长账号绑定', accounts: '关联账号',
  assessments: '评估报告', progress_reports: '成长报告', leads: '关联线索',
};

// blocker 形状以文案字段优先，计数/标量明细一并展示，未知字段不静默吞掉
export function formatBlocker(blocker) {
  if (blocker == null) return '未知拦截项';
  if (typeof blocker === 'string') return blocker;
  if (typeof blocker !== 'object') return String(blocker);
  const type = blocker.type || blocker.kind || blocker.code || blocker.field || '';
  const label = blocker.label || blocker.message || blocker.reason || blocker.title || blocker.name
    || (type ? (BLOCKER_LABELS[type] || type) : '拦截项');
  const parts = [String(label)];
  const count = blocker.count ?? blocker.total ?? blocker.n;
  if (count != null && !String(label).includes(String(count))) parts.push(`${count} ${/hours|balance/.test(type) ? '节' : '条'}`);
  const skip = new Set(['type', 'kind', 'code', 'field', 'label', 'message', 'reason', 'title', 'name', 'count', 'total', 'n']);
  Object.entries(blocker).forEach(([k, v]) => {
    if (skip.has(k) || v == null || v === '') return;
    if (Array.isArray(v)) { if (v.length) parts.push(`${k}: ${v.slice(0, 10).join(', ')}${v.length > 10 ? '…' : ''}`); }
    else if (typeof v !== 'object') parts.push(`${k}: ${v}`);
  });
  return parts.join(' · ');
}

// 软查重 409：code=DUPLICATE_STUDENT + existing_student_id（位置兼容 error/details/顶层）
export function duplicateExistingStudentId(err) {
  if (err?.existing_student_id != null) return err.existing_student_id;
  if (err?.error?.existing_student_id != null) return err.error.existing_student_id;
  if (err?.data?.existing_student_id != null) return err.data.existing_student_id;
  const details = Array.isArray(err?.details) ? err.details : [];
  const hit = details.find((d) => d?.existing_student_id != null);
  return hit ? hit.existing_student_id : null;
}

export function isDuplicateStudentError(err) {
  return err?.status === 409 && (err?.code === 'DUPLICATE_STUDENT' || duplicateExistingStudentId(err) != null);
}

// 包C新字段：时区常用下拉（自定义走 timezone_custom 自由填写 IANA 名称）
export const TIMEZONE_OPTIONS = [
  'Asia/Shanghai', 'Asia/Manila', 'Asia/Singapore', 'Asia/Hong_Kong', 'Asia/Taipei',
  'Asia/Tokyo', 'Australia/Sydney', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'UTC',
];

export function resolveTimezone(form) {
  if (!form) return '';
  return form.timezone === '__custom'
    ? String(form.timezone_custom || '').trim()
    : String(form.timezone || '').trim();
}

// 编辑表单时区回填：常用值进下拉，非常用值进自定义框，不静默丢弃
export function timezoneFormFields(timezone) {
  const tz = String(timezone || '').trim();
  if (!tz) return { timezone: '', timezone_custom: '' };
  return TIMEZONE_OPTIONS.includes(tz)
    ? { timezone: tz, timezone_custom: '' }
    : { timezone: '__custom', timezone_custom: tz };
}

// 乐观锁 409 与状态流转 409 区分（后端契约：error.code="version_conflict" 小写，
// details 含 current_version）：只认 code 大小写不敏感精确匹配 version_conflict，
// 不靠文案/子串猜——状态流转等其他 409 不误入此分支，版本冲突也先于 force 分支拦截。
export function isVersionConflictError(err) {
  if (err?.status !== 409) return false;
  const code = String(err?.code || err?.error?.code || err?.data?.error?.code || '')
    .trim().toLowerCase();
  return code === 'version_conflict';
}

// 版本冲突时后端 details.current_version（对象或数组形态都认；api.js 透传
// err.error/err.data 原文，err.details 数组化后对象形态 details 靠这两处取）。
// 只用于提示当前版本，绝不拿它自动重发覆盖他人修改。
export function versionConflictCurrentVersion(err) {
  for (const v of [err?.current_version, err?.error?.current_version]) {
    if (v != null && String(v).trim() !== '') return v;
  }
  const candidates = [
    err?.details, err?.error?.details, err?.data?.error?.details, err?.data?.details,
  ];
  for (const c of candidates) {
    if (c == null || typeof c !== 'object') continue;
    if (Array.isArray(c)) {
      const hit = c.find((d) => d?.current_version != null);
      if (hit) return hit.current_version;
    } else if (c.current_version != null) {
      return c.current_version;
    }
  }
  return null;
}

// 课时输入校验：NaN/空/≤0 一律拦截，不静默变 1
export function parsePositiveHours(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}
