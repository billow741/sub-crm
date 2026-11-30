/**
 * SunnyBridge App 学伴桥接路由
 * 挂载路径: /api/v1/bridge
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { bridgeAuth } from '../middleware/bridgeAuth.js';
import { success, error } from '../utils/response.js';
import { validate } from '../utils/validation.js';

const bridge = new Hono();

// 6 位绑定码字符集（去掉易混淆字符 0/O/1/I，共 32 位，无取模偏差）
const BIND_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const BIND_CODE_LENGTH = 6;
const BIND_CODE_TTL_MS = 24 * 60 * 60 * 1000;

// 除 POST /bind-codes 外，其余全部走 HMAC 服务间鉴权
bridge.use('*', async (c, next) => {
  const relPath = c.req.path.replace(/^\/api\/v1\/bridge/, '') || '/';
  if (relPath === '/bind-codes' && c.req.method === 'POST') {
    return next();
  }
  return bridgeAuth(c, next);
});

const createBindCodeSchema = z.object({
  student_id: z.coerce.number().int().positive('student_id 必须为正整数')
});

const previewBindSchema = z.object({
  code: z.string().trim().min(1, 'code 不能为空').max(16)
});

const confirmBindSchema = z.object({
  code: z.string().trim().min(1, 'code 不能为空').max(16),
  app_openid: z.string().trim().min(1, 'app_openid 不能为空').max(200)
});

const unbindSchema = z.object({
  student_id: z.coerce.number().int().positive('student_id 必须为正整数').optional(),
  app_openid: z.string().trim().min(1, 'app_openid 不能为空').max(200).optional()
}).refine(data => data.student_id !== undefined || data.app_openid !== undefined, {
  message: 'student_id 或 app_openid 至少提供一个'
});

function parseUtcMs(ts) {
  if (!ts) return NaN;
  const s = String(ts).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) {
    return Date.parse(s.replace(' ', 'T') + 'Z');
  }
  return Date.parse(s);
}

function getBeijingToday() {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function generateBindCode() {
  const bytes = new Uint8Array(BIND_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < BIND_CODE_LENGTH; i++) {
    code += BIND_CODE_ALPHABET[bytes[i] & 31];
  }
  return code;
}

function getDisplayName(student) {
  if (student?.english_name && student.english_name.trim()) {
    return student.english_name.trim();
  }
  return student?.name || '';
}

function maskChineseName(name) {
  if (!name || typeof name !== 'string') return '';
  const chars = Array.from(name.trim());
  if (chars.length === 0) return '';
  if (chars.length === 1) return '*';
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

function splitFbVocab(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const seen = new Set();
  const result = [];
  for (const part of raw.split(/[\r\n,，、;；]+/)) {
    const cleaned = part
      .replace(/^\s*(?:[-*•·]+|\d+[.)、])\s*/, '')
      .trim();
    if (!cleaned) continue;
    if (/^[\p{P}\p{S}\d\s]+$/u.test(cleaned)) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
  }
  return result;
}

function splitFbPatterns(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const seen = new Set();
  const result = [];
  for (const line of raw.split(/[\r\n]+/)) {
    const cleaned = line
      .replace(/^\s*(?:[-*•·]+|\d+[.)、])\s*/, '')
      .trim();
    if (!cleaned) continue;
    if (/^[\p{P}\p{S}\d\s]+$/u.test(cleaned)) continue;
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function parseJsonArraySafe(raw) {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function filterByPageRange(items, pageFrom, pageTo) {
  if (!Array.isArray(items) || items.length === 0) return items;
  if (!pageFrom && !pageTo) return items;
  const pFrom = pageFrom || 1;
  const pTo = pageTo || 9999;
  const hasAnyPage = items.some(
    item => item && typeof item === 'object' && item.page !== undefined && item.page !== null
  );
  if (!hasAnyPage) return items;

  const filtered = items.filter(item => {
    if (!item || typeof item !== 'object' || item.page === undefined || item.page === null) {
      return true;
    }
    return item.page >= pFrom && item.page <= pTo;
  });
  return filtered.length > 0 ? filtered : items;
}

function normalizeUnitItems(rawJson, primaryKey, fallbackKeys, pageFrom, pageTo) {
  const parsed = parseJsonArraySafe(rawJson);
  if (parsed.length === 0) return [];
  const ranged = filterByPageRange(parsed, pageFrom, pageTo);
  const seen = new Set();
  const result = [];

  for (const item of ranged) {
    let text = '';
    if (typeof item === 'string') {
      text = item.trim();
    } else if (item && typeof item === 'object') {
      const candidate = item[primaryKey] ?? fallbackKeys.map(k => item[k]).find(v => typeof v === 'string' && v.trim());
      if (typeof candidate === 'string') {
        text = candidate.trim();
      }
    }
    if (!text) continue;
    const dedupKey = primaryKey === 'word' ? text.toLowerCase() : text;
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      result.push(text);
    }
  }
  return result;
}

function parsePronunciationErrors(raw) {
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : raw;
  } catch {
    return raw;
  }
}

async function resolvePrimaryTextbookCode(DB, studentId) {
  const cls = await DB.prepare(`
    SELECT textbook_code, fb_lesson_level
    FROM classes
    WHERE student_id = ?
      AND status IN ('completed', 'scheduled')
      AND (
        (textbook_code IS NOT NULL AND TRIM(textbook_code) != '')
        OR (fb_lesson_level IS NOT NULL AND TRIM(fb_lesson_level) != '')
      )
    ORDER BY CASE WHEN status = 'completed' THEN 0 ELSE 1 END,
             date DESC,
             COALESCE(start_time, '') DESC,
             id DESC
    LIMIT 1
  `).bind(studentId).first();

  if (cls) {
    const code = (cls.textbook_code || cls.fb_lesson_level || '').trim();
    if (code) return code;
  }

  try {
    const progress = await DB.prepare(`
      SELECT textbook_code
      FROM student_textbook_progress
      WHERE student_id = ? AND textbook_code IS NOT NULL AND TRIM(textbook_code) != ''
      ORDER BY CASE WHEN status = 'in_progress' THEN 0 ELSE 1 END,
               updated_at DESC,
               id DESC
      LIMIT 1
    `).bind(studentId).first();
    if (progress?.textbook_code) {
      return progress.textbook_code.trim();
    }
  } catch {
    // 兼容未建进度表的环境
  }

  return null;
}

async function fetchUnitContent(DB, textbookCode, unitNumber) {
  if (!textbookCode || !unitNumber) return null;
  try {
    return await DB.prepare(`
      SELECT uc.vocab, uc.patterns
      FROM unit_content uc
      LEFT JOIN textbook_units tu ON uc.unit_id = tu.id
      LEFT JOIN textbooks t ON tu.textbook_id = t.id
      WHERE (uc.textbook_code = ? OR t.code = ?) AND uc.unit_number = ?
      LIMIT 1
    `).bind(textbookCode, textbookCode, unitNumber).first();
  } catch {
    return null;
  }
}

function buildLessonContent({ fbVocab, fbPatterns, unitContent, pageFrom, pageTo, hasFeedbackMeta }) {
  let vocab = splitFbVocab(fbVocab);
  let vocabSource = vocab.length > 0 ? 'feedback' : null;
  if (vocab.length === 0 && unitContent?.vocab) {
    vocab = normalizeUnitItems(unitContent.vocab, 'word', ['text', 'name'], pageFrom, pageTo);
    if (vocab.length > 0) {
      vocabSource = 'unit_content';
    }
  }

  let patterns = [];
  let patternsSource = null;
  if (unitContent?.patterns) {
    patterns = normalizeUnitItems(unitContent.patterns, 'pattern', ['sentence', 'text'], pageFrom, pageTo);
    if (patterns.length > 0) {
      patternsSource = 'unit_content';
    }
  }
  if (patterns.length === 0) {
    patterns = splitFbPatterns(fbPatterns);
    if (patterns.length > 0) {
      patternsSource = 'feedback';
    }
  }

  let source;
  if (vocabSource && patternsSource) {
    source = vocabSource === patternsSource ? vocabSource : 'mixed';
  } else if (vocabSource || patternsSource) {
    source = vocabSource || patternsSource;
  } else {
    source = hasFeedbackMeta ? 'feedback' : 'unit_content';
  }

  return { vocab, patterns, source, vocab_source: vocabSource, patterns_source: patternsSource };
}

/**
 * POST /api/v1/bridge/bind-codes
 * 管理端生成 6 位绑定码（24 小时有效，同一学员旧未用码自动作废）
 */
bridge.post('/bind-codes', validate(createBindCodeSchema), async (c) => {
  const DB = c.env.DB;
  const userRole = c.get('userRole') || 'super_admin';
  const contextOrgId = c.get('orgId');

  if (userRole !== 'super_admin' && userRole !== 'org_admin') {
    return c.json(error('FORBIDDEN', '无权限生成绑定码'), 403);
  }
  if (userRole === 'org_admin' && !contextOrgId) {
    return c.json(error('FORBIDDEN', '机构管理员缺少机构身份信息'), 403);
  }

  const { student_id: studentId } = c.req.validated;
  const student = await DB.prepare(
    'SELECT id, name, english_name, organization_id FROM students WHERE id = ?'
  ).bind(studentId).first();

  if (!student) {
    return c.json(error('NOT_FOUND', '学员不存在'), 404);
  }
  if (userRole === 'org_admin' && student.organization_id && student.organization_id !== contextOrgId) {
    return c.json(error('FORBIDDEN', '无权为其他机构学员生成绑定码'), 403);
  }

  const nowMs = Date.now();
  const invalidatedAt = new Date(nowMs - 1000).toISOString();
  const expiresAt = new Date(nowMs + BIND_CODE_TTL_MS).toISOString();
  const createdAt = new Date(nowMs).toISOString();
  const createdBy = userRole === 'org_admin' ? `org_admin:${contextOrgId}` : userRole;

  // 同一学员生成新码时，旧未用有效码作废
  await DB.prepare(`
    UPDATE app_bind_codes
    SET expires_at = ?
    WHERE student_id = ?
      AND used_at IS NULL
      AND datetime(expires_at) > datetime('now')
  `).bind(invalidatedAt, studentId).run();

  let generatedCode = null;
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = generateBindCode();
    try {
      await DB.prepare(`
        INSERT INTO app_bind_codes (code, student_id, expires_at, created_by, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).bind(candidate, studentId, expiresAt, createdBy, createdAt).run();
      generatedCode = candidate;
      break;
    } catch (err) {
      if (err.message && err.message.includes('UNIQUE constraint')) {
        continue;
      }
      throw err;
    }
  }

  if (!generatedCode) {
    return c.json(error('INTERNAL_ERROR', '生成绑定码失败，请重试'), 500);
  }

  return c.json(success({
    code: generatedCode,
    expires_at: expiresAt
  }), 201);
});

/**
 * POST /api/v1/bridge/bind/preview
 * 校验绑定码有效性并返回脱敏学员预览信息
 */
bridge.post('/bind/preview', validate(previewBindSchema), async (c) => {
  const DB = c.env.DB;
  const code = c.req.validated.code.toUpperCase();

  const codeRow = await DB.prepare(
    'SELECT id, code, student_id, expires_at, used_at FROM app_bind_codes WHERE code = ?'
  ).bind(code).first();

  if (!codeRow || codeRow.used_at || parseUtcMs(codeRow.expires_at) <= Date.now()) {
    return c.json(success({
      valid: false,
      student_id: null,
      display_name: null,
      masked_name: null,
      textbook_code: null,
      already_bound: false
    }));
  }

  const student = await DB.prepare(
    'SELECT id, name, english_name FROM students WHERE id = ?'
  ).bind(codeRow.student_id).first();

  if (!student) {
    return c.json(success({
      valid: false,
      student_id: null,
      display_name: null,
      masked_name: null,
      textbook_code: null,
      already_bound: false
    }));
  }

  const activeBinding = await DB.prepare(
    "SELECT id FROM student_app_bindings WHERE student_id = ? AND status = 'active' LIMIT 1"
  ).bind(student.id).first();

  const textbookCode = await resolvePrimaryTextbookCode(DB, student.id);

  return c.json(success({
    valid: true,
    student_id: student.id,
    display_name: getDisplayName(student),
    masked_name: maskChineseName(student.name),
    textbook_code: textbookCode,
    already_bound: !!activeBinding
  }));
});

/**
 * POST /api/v1/bridge/bind/confirm
 * 核销绑定码并写入 active 绑定记录
 */
bridge.post('/bind/confirm', validate(confirmBindSchema), async (c) => {
  const DB = c.env.DB;
  const code = c.req.validated.code.toUpperCase();
  const appOpenid = c.req.validated.app_openid;

  const codeRow = await DB.prepare(
    'SELECT id, code, student_id, expires_at, used_at FROM app_bind_codes WHERE code = ?'
  ).bind(code).first();

  if (!codeRow) {
    return c.json(error('INVALID_CODE', '绑定码不存在'), 400);
  }
  if (codeRow.used_at) {
    return c.json(error('CODE_USED', '绑定码已被核销'), 400);
  }
  if (parseUtcMs(codeRow.expires_at) <= Date.now()) {
    return c.json(error('CODE_EXPIRED', '绑定码已过期'), 400);
  }

  const student = await DB.prepare(
    'SELECT id, name, english_name FROM students WHERE id = ?'
  ).bind(codeRow.student_id).first();

  if (!student) {
    return c.json(error('NOT_FOUND', '学员不存在'), 404);
  }

  const existingBinding = await DB.prepare(
    "SELECT id FROM student_app_bindings WHERE student_id = ? AND status = 'active' LIMIT 1"
  ).bind(student.id).first();

  if (existingBinding) {
    return c.json(error('ALREADY_BOUND', '该学员已绑定 App 账号，请先解绑'), 409);
  }

  const nowIso = new Date().toISOString();

  // 原子条件核销绑定码，防止并发重复核销
  const redeemRes = await DB.prepare(`
    UPDATE app_bind_codes
    SET used_at = ?
    WHERE id = ?
      AND used_at IS NULL
      AND datetime(expires_at) > datetime('now')
  `).bind(nowIso, codeRow.id).run();

  if (!redeemRes.meta || redeemRes.meta.changes !== 1) {
    return c.json(error('CODE_UNAVAILABLE', '绑定码已核销或已过期'), 409);
  }

  try {
    await DB.prepare(`
      INSERT INTO student_app_bindings (student_id, app_openid, status, bound_at, created_at, updated_at)
      VALUES (?, ?, 'active', ?, ?, ?)
    `).bind(student.id, appOpenid, nowIso, nowIso, nowIso).run();
  } catch (err) {
    // 若并发触发 active 唯一索引冲突，回滚绑定码核销状态
    await DB.prepare(
      'UPDATE app_bind_codes SET used_at = NULL WHERE id = ? AND used_at = ?'
    ).bind(codeRow.id, nowIso).run();

    if (err.message && err.message.includes('UNIQUE constraint')) {
      return c.json(error('ALREADY_BOUND', '该学员已绑定 App 账号，请先解绑'), 409);
    }
    throw err;
  }

  return c.json(success({
    bound: true,
    student_id: student.id,
    display_name: getDisplayName(student),
    bound_at: nowIso
  }));
});

/**
 * POST /api/v1/bridge/bind/unbind
 * 将 active 绑定置为 unbound
 */
bridge.post('/bind/unbind', validate(unbindSchema), async (c) => {
  const DB = c.env.DB;
  const { student_id: studentId, app_openid: appOpenid } = c.req.validated;

  const conditions = ["status = 'active'"];
  const params = [];
  if (studentId !== undefined) {
    conditions.push('student_id = ?');
    params.push(studentId);
  }
  if (appOpenid !== undefined) {
    conditions.push('app_openid = ?');
    params.push(appOpenid);
  }

  const nowIso = new Date().toISOString();
  const result = await DB.prepare(`
    UPDATE student_app_bindings
    SET status = 'unbound', unbound_at = ?, updated_at = ?
    WHERE ${conditions.join(' AND ')}
  `).bind(nowIso, nowIso, ...params).run();

  if (!result.meta || result.meta.changes === 0) {
    return c.json(error('NOT_FOUND', '未找到有效的绑定记录'), 404);
  }

  return c.json(success({
    unbound: true,
    unbound_at: nowIso
  }));
});

/**
 * GET /api/v1/bridge/students/:studentId/study-pack
 * 聚合学员课后/课前学伴包
 */
bridge.get('/students/:studentId/study-pack', async (c) => {
  const DB = c.env.DB;
  const studentIdParam = c.req.param('studentId');
  if (!/^\d+$/.test(studentIdParam)) {
    return c.json(error('BAD_REQUEST', '无效的 studentId'), 400);
  }
  const studentId = parseInt(studentIdParam, 10);
  if (studentId <= 0) {
    return c.json(error('BAD_REQUEST', '无效的 studentId'), 400);
  }

  const student = await DB.prepare(
    'SELECT id, name, english_name FROM students WHERE id = ?'
  ).bind(studentId).first();

  if (!student) {
    return c.json(error('NOT_FOUND', '学员不存在'), 404);
  }

  const lastCompletedClass = await DB.prepare(`
    SELECT id, date, start_time, textbook_code, unit_number, page_from, page_to,
           fb_lesson_level, fb_unit, fb_vocab, fb_patterns, fb_pronunciation_errors,
           fb_homework, fb_next_preview,
           next_textbook_code, next_unit_number, next_page_from, next_page_to,
           updated_at
    FROM classes
    WHERE student_id = ? AND status = 'completed'
    ORDER BY date DESC, COALESCE(start_time, '') DESC, id DESC
    LIMIT 1
  `).bind(studentId).first();

  const today = getBeijingToday();
  const nextScheduledClass = await DB.prepare(`
    SELECT id, date, start_time, textbook_code, unit_number, page_from, page_to,
           fb_lesson_level, fb_unit, fb_vocab, fb_patterns, fb_pronunciation_errors,
           fb_homework, fb_next_preview
    FROM classes
    WHERE student_id = ? AND status = 'scheduled' AND date >= ?
    ORDER BY date ASC, COALESCE(start_time, '') ASC, id ASC
    LIMIT 1
  `).bind(studentId, today).first();

  let lastClass = null;
  if (lastCompletedClass) {
    const tbCode = (lastCompletedClass.textbook_code || lastCompletedClass.fb_lesson_level || '').trim() || null;
    const rawUnit = lastCompletedClass.unit_number ?? parseInt(lastCompletedClass.fb_unit, 10);
    const unitNum = Number.isInteger(rawUnit) && rawUnit > 0 ? rawUnit : null;
    const unitContent = await fetchUnitContent(DB, tbCode, unitNum);
    const pronErrors = parsePronunciationErrors(lastCompletedClass.fb_pronunciation_errors);
    const hasFeedbackMeta = !!(
      (lastCompletedClass.fb_homework && lastCompletedClass.fb_homework.trim()) ||
      (Array.isArray(pronErrors) ? pronErrors.length > 0 : !!pronErrors)
    );

    const { vocab, patterns, source, vocab_source, patterns_source } = buildLessonContent({
      fbVocab: lastCompletedClass.fb_vocab,
      fbPatterns: lastCompletedClass.fb_patterns,
      unitContent,
      pageFrom: lastCompletedClass.page_from ?? null,
      pageTo: lastCompletedClass.page_to ?? null,
      hasFeedbackMeta
    });

    lastClass = {
      class_id: lastCompletedClass.id,
      date: lastCompletedClass.date,
      textbook_code: tbCode,
      unit_number: unitNum,
      page_from: lastCompletedClass.page_from ?? null,
      page_to: lastCompletedClass.page_to ?? null,
      vocab,
      patterns,
      pronunciation_errors: pronErrors,
      homework: lastCompletedClass.fb_homework ?? null,
      source,
      vocab_source,
      patterns_source
    };
  }

  let nextClass = null;
  if (nextScheduledClass) {
    const tbCode = (
      nextScheduledClass.textbook_code ||
      nextScheduledClass.fb_lesson_level ||
      lastCompletedClass?.next_textbook_code ||
      ''
    ).trim() || null;
    const rawUnit =
      nextScheduledClass.unit_number ??
      (nextScheduledClass.fb_unit ? parseInt(nextScheduledClass.fb_unit, 10) : null) ??
      lastCompletedClass?.next_unit_number;
    const unitNum = Number.isInteger(rawUnit) && rawUnit > 0 ? rawUnit : null;
    const pageFrom = nextScheduledClass.page_from ?? lastCompletedClass?.next_page_from ?? null;
    const pageTo = nextScheduledClass.page_to ?? lastCompletedClass?.next_page_to ?? null;

    const unitContent = await fetchUnitContent(DB, tbCode, unitNum);
    const pronErrors = parsePronunciationErrors(nextScheduledClass.fb_pronunciation_errors);
    const hasFeedbackMeta = !!(
      (nextScheduledClass.fb_homework && nextScheduledClass.fb_homework.trim()) ||
      (Array.isArray(pronErrors) ? pronErrors.length > 0 : !!pronErrors)
    );

    const { vocab, patterns, source, vocab_source, patterns_source } = buildLessonContent({
      fbVocab: nextScheduledClass.fb_vocab,
      fbPatterns: nextScheduledClass.fb_patterns,
      unitContent,
      pageFrom,
      pageTo,
      hasFeedbackMeta
    });

    nextClass = {
      class_id: nextScheduledClass.id,
      date: nextScheduledClass.date,
      scheduled_date: nextScheduledClass.date,
      textbook_code: tbCode,
      unit_number: unitNum,
      page_from: pageFrom,
      page_to: pageTo,
      vocab,
      patterns,
      pronunciation_errors: pronErrors,
      homework: nextScheduledClass.fb_homework ?? null,
      preview_note: nextScheduledClass.fb_next_preview ?? lastCompletedClass?.fb_next_preview ?? null,
      source,
      vocab_source,
      patterns_source
    };
  } else if (
    lastCompletedClass &&
    (
      lastCompletedClass.next_textbook_code ||
      lastCompletedClass.next_unit_number ||
      lastCompletedClass.next_page_from ||
      lastCompletedClass.next_page_to ||
      lastCompletedClass.fb_next_preview
    )
  ) {
    const tbCode = (
      lastCompletedClass.next_textbook_code ||
      lastCompletedClass.textbook_code ||
      lastCompletedClass.fb_lesson_level ||
      ''
    ).trim() || null;
    const unitNum = lastCompletedClass.next_unit_number ?? null;
    const pageFrom = lastCompletedClass.next_page_from ?? null;
    const pageTo = lastCompletedClass.next_page_to ?? null;
    const unitContent = await fetchUnitContent(DB, tbCode, unitNum);

    const { vocab, patterns, source, vocab_source, patterns_source } = buildLessonContent({
      fbVocab: null,
      fbPatterns: null,
      unitContent,
      pageFrom,
      pageTo,
      hasFeedbackMeta: false
    });

    nextClass = {
      class_id: null,
      date: null,
      scheduled_date: null,
      textbook_code: tbCode,
      unit_number: unitNum,
      page_from: pageFrom,
      page_to: pageTo,
      vocab,
      patterns,
      pronunciation_errors: [],
      homework: null,
      preview_note: lastCompletedClass.fb_next_preview ?? null,
      source,
      vocab_source,
      patterns_source
    };
  }

  const primaryTextbookCode = await resolvePrimaryTextbookCode(DB, studentId);

  return c.json(success({
    student_summary: {
      student_id: student.id,
      display_name: getDisplayName(student),
      textbook_code: primaryTextbookCode
    },
    last_class: lastClass,
    next_class: nextClass,
    data_version: lastCompletedClass ? lastCompletedClass.updated_at : null
  }));
});

export default bridge;
