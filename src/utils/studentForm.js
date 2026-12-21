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
