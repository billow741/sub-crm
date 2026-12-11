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

// 除 POST /bind-codes、练习只读汇总 GET 与作业布置/列表（浏览器直连）外，
// 其余全部走 HMAC 服务间鉴权。浏览器直连接口无法持有 HMAC 密钥，沿用 CRM
// 现行 X-User-Role 口径，路由内再做角色/机构校验；App 侧写接口
// practice-report / assignment-complete 仍走 HMAC。
bridge.use('*', async (c, next) => {
  const relPath = c.req.path.replace(/^\/api\/v1\/bridge/, '') || '/';
  if (relPath === '/bind-codes' && c.req.method === 'POST') {
    return next();
  }
  if (
    c.req.method === 'GET' &&
    (relPath === '/practice-summaries' || /^\/students\/\d+\/practice-summary$/.test(relPath))
  ) {
    return next();
  }
  // 学伴二期④：教师端/管理端布置与查看作业（浏览器直连，路由内角色校验）
  if (relPath === '/assignments' && (c.req.method === 'GET' || c.req.method === 'POST')) {
    return next();
  }
  if (c.req.method === 'POST' && /^\/assignments\/\d+\/cancel$/.test(relPath)) {
    return next();
  }
  return bridgeAuth(c, next);
});

// 学伴二期③多孩：可一次为多名学员生成绑定码（student_ids 数组），单学员旧口径不变
const createBindCodeSchema = z.object({
  student_id: z.coerce.number().int().positive('student_id 必须为正整数').optional(),
  student_ids: z.array(z.coerce.number().int().positive('student_ids 须为正整数数组'))
    .min(1).max(10).optional()
}).refine(data => data.student_id !== undefined || (data.student_ids && data.student_ids.length > 0), {
  message: 'student_id 或 student_ids 至少提供一个'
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

const boolLike = z.union([z.boolean(), z.number()])
  .transform(v => v === true || v === 1);

// 学伴二期阶段1+⑤⑥：练习回流聚合上报（只收原始分聚合，不收校准分；模拟评测由 App 侧剔除）
// class_id 可空：只回写纠音词/绘本阅读时可不带课程（此时不写 practice_log 聚合行）
const practiceReportSchema = z.object({
  student_id: z.coerce.number().int().positive('student_id 必须为正整数'),
  class_id: z.coerce.number().int().positive('class_id 必须为正整数').nullable().optional(),
  practice_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'practice_date 须为 YYYY-MM-DD'),
  vocab_done: z.coerce.number().int().min(0).default(0),
  vocab_total: z.coerce.number().int().min(0).default(0),
  pattern_done: z.coerce.number().int().min(0).default(0),
  pattern_total: z.coerce.number().int().min(0).default(0),
  pass_rate: z.coerce.number().min(0).max(1).nullable().optional(),       // 达标率 0~1
  raw_avg_score: z.coerce.number().min(0).max(100).nullable().optional(), // 原始分均分 0~100
  // ⑤纠音词达标回写：[{word, passed, best_score}]，best_score 为原始分
  correction_words: z.array(z.object({
    word: z.string().trim().min(1).max(100),
    passed: boolLike,
    best_score: z.coerce.number().min(0).max(100).nullable().optional()
  })).max(100).optional(),
  // ⑥绘本阅读回流：{book_id, book_title, completed}
  reading: z.object({
    book_id: z.union([z.string().trim().max(200), z.number()]).nullable().optional(),
    book_title: z.string().trim().max(300).nullable().optional(),
    completed: boolLike.optional()
  }).nullable().optional()
}).refine(data => data.vocab_done <= data.vocab_total, {
  message: 'vocab_done 不能大于 vocab_total'
}).refine(data => data.pattern_done <= data.pattern_total, {
  message: 'pattern_done 不能大于 pattern_total'
}).refine(
  data => data.class_id || (data.correction_words && data.correction_words.length > 0) || data.reading,
  { message: 'class_id、correction_words、reading 至少提供一项' }
);

// 学伴二期④：老师布置作业（指定生词/句型/绘本标题）
const assignmentItemsSchema = z.object({
  vocab: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  patterns: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  reading_title: z.string().trim().max(300).nullable().optional(),
  reading: z.union([
    z.string().trim().max(300),
    z.object({ title: z.string().trim().max(300).optional(), book_title: z.string().trim().max(300).optional() })
  ]).nullable().optional()
});

const createAssignmentSchema = z.object({
  student_id: z.coerce.number().int().positive('student_id 必须为正整数'),
  teacher_id: z.coerce.number().int().positive('teacher_id 必须为正整数').nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  items: assignmentItemsSchema.optional(),
  items_json: z.union([z.string().max(10000), assignmentItemsSchema]).optional(),
  due_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'due_date 须为 YYYY-MM-DD').nullable().optional()
});

const assignmentCompleteSchema = z.object({
  assignment_id: z.coerce.number().int().positive('assignment_id 必须为正整数'),
  student_id: z.coerce.number().int().positive('student_id 必须为正整数').optional(),
  app_openid: z.string().trim().min(1).max(200).optional()
});

// 四舍五入到两位小数，消除浮点误差（与 students.js 的 r2 同口径）
const r2 = (n) => Math.round((n || 0) * 100) / 100;
const r4 = (n) => Math.round((n || 0) * 10000) / 10000;

// classes.date + start_time（均为北京时间本地值）拼成本地 ISO 时间；无 start_time 返回 null
function formatScheduledAt(date, startTime) {
  if (!date || !startTime) return null;
  const m = String(startTime).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const hh = m[1].padStart(2, '0');
  return `${date}T${hh}:${m[2]}:${m[3] || '00'}`;
}

function beijingDateOffset(days) {
  return new Date(Date.now() + 8 * 60 * 60 * 1000 + days * 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);
}

/**
 * 批量取学员练习汇总：最近一次 + 近 7 天（北京时间，含今天）聚合。
 * 返回 { [student_id]: { student_id, latest, last7 } }，无记录学员 latest=null、last7 全 0。
 */
async function fetchPracticeSummaries(DB, studentIds) {
  const to = beijingDateOffset(0);
  const from = beijingDateOffset(-6);
  const summaries = {};
  for (const id of studentIds) {
    summaries[id] = {
      student_id: id,
      latest: null,
      last7: {
        from,
        to,
        days: 0,
        reports: 0,
        vocab_done: 0,
        vocab_total: 0,
        pattern_done: 0,
        pattern_total: 0,
        completion_rate: null,
        avg_pass_rate: null,
        avg_raw_score: null
      },
      // ⑤纠音词：最近一批达标情况 + 待复查（每词最新状态未达标）清单
      correction: { latest_date: null, words: [], passed_count: 0, total: 0, pending_review: [] },
      // ⑥绘本：最近阅读记录
      reading: { latest: null, recent: [] }
    };
  }
  if (studentIds.length === 0) return summaries;

  const placeholders = studentIds.map(() => '?').join(', ');

  const latestRows = await DB.prepare(`
    SELECT student_id, class_id, practice_date, vocab_done, vocab_total,
           pattern_done, pattern_total, pass_rate, raw_avg_score, updated_at
    FROM (
      SELECT *, ROW_NUMBER() OVER (
        PARTITION BY student_id
        ORDER BY practice_date DESC, updated_at DESC, id DESC
      ) AS rn
      FROM companion_practice_log
      WHERE student_id IN (${placeholders})
    )
    WHERE rn = 1
  `).bind(...studentIds).all();
  for (const row of latestRows.results || []) {
    if (summaries[row.student_id]) summaries[row.student_id].latest = row;
  }

  const aggRows = await DB.prepare(`
    SELECT student_id,
           COUNT(DISTINCT practice_date) AS days,
           COUNT(*) AS reports,
           COALESCE(SUM(vocab_done), 0) AS vocab_done,
           COALESCE(SUM(vocab_total), 0) AS vocab_total,
           COALESCE(SUM(pattern_done), 0) AS pattern_done,
           COALESCE(SUM(pattern_total), 0) AS pattern_total,
           AVG(pass_rate) AS avg_pass_rate,
           AVG(raw_avg_score) AS avg_raw_score
    FROM companion_practice_log
    WHERE student_id IN (${placeholders})
      AND practice_date >= ? AND practice_date <= ?
    GROUP BY student_id
  `).bind(...studentIds, from, to).all();
  for (const row of aggRows.results || []) {
    const target = summaries[row.student_id];
    if (!target) continue;
    const done = (row.vocab_done || 0) + (row.pattern_done || 0);
    const total = (row.vocab_total || 0) + (row.pattern_total || 0);
    target.last7 = {
      from,
      to,
      days: row.days || 0,
      reports: row.reports || 0,
      vocab_done: row.vocab_done || 0,
      vocab_total: row.vocab_total || 0,
      pattern_done: row.pattern_done || 0,
      pattern_total: row.pattern_total || 0,
      completion_rate: total > 0 ? r4(done / total) : null,
      avg_pass_rate: row.avg_pass_rate === null || row.avg_pass_rate === undefined ? null : r4(row.avg_pass_rate),
      avg_raw_score: row.avg_raw_score === null || row.avg_raw_score === undefined ? null : r2(row.avg_raw_score)
    };
  }

  // ⑤⑥纠音词与绘本阅读（039 表未迁移的环境降级为空，不拖垮练习汇总）
  try {
    const corrLatestRows = await DB.prepare(`
      SELECT cw.student_id, cw.practice_date, cw.word, cw.passed, cw.best_score
      FROM companion_correction_words cw
      JOIN (
        SELECT student_id, MAX(practice_date) AS max_date
        FROM companion_correction_words
        WHERE student_id IN (${placeholders})
        GROUP BY student_id
      ) m ON m.student_id = cw.student_id AND m.max_date = cw.practice_date
      WHERE cw.student_id IN (${placeholders})
      ORDER BY cw.student_id, cw.word
    `).bind(...studentIds, ...studentIds).all();
    for (const row of corrLatestRows.results || []) {
      const target = summaries[row.student_id];
      if (!target) continue;
      target.correction.latest_date = row.practice_date;
      target.correction.words.push({
        word: row.word,
        passed: row.passed === 1,
        best_score: row.best_score ?? null,
        practice_date: row.practice_date
      });
    }
    for (const id of studentIds) {
      const corr = summaries[id].correction;
      corr.total = corr.words.length;
      corr.passed_count = corr.words.filter(w => w.passed).length;
    }

    const pendingRows = await DB.prepare(`
      SELECT student_id, word, passed, best_score, practice_date
      FROM (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY student_id, LOWER(word)
          ORDER BY practice_date DESC, updated_at DESC, id DESC
        ) AS rn
        FROM companion_correction_words
        WHERE student_id IN (${placeholders})
      )
      WHERE rn = 1 AND passed = 0
      ORDER BY student_id, practice_date DESC, word
    `).bind(...studentIds).all();
    for (const row of pendingRows.results || []) {
      const target = summaries[row.student_id];
      if (!target || target.correction.pending_review.length >= 20) continue;
      target.correction.pending_review.push({
        word: row.word,
        passed: false,
        best_score: row.best_score ?? null,
        practice_date: row.practice_date
      });
    }

    const readingRows = await DB.prepare(`
      SELECT student_id, book_id, book_title, completed, practice_date, updated_at
      FROM (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY student_id
          ORDER BY practice_date DESC, updated_at DESC, id DESC
        ) AS rn
        FROM companion_reading_log
        WHERE student_id IN (${placeholders})
      )
      WHERE rn <= 5
      ORDER BY student_id, practice_date DESC, updated_at DESC, id DESC
    `).bind(...studentIds).all();
    for (const row of readingRows.results || []) {
      const target = summaries[row.student_id];
      if (!target) continue;
      target.reading.recent.push({
        book_id: row.book_id ?? null,
        book_title: row.book_title ?? null,
        completed: row.completed === 1,
        practice_date: row.practice_date
      });
    }
    for (const id of studentIds) {
      summaries[id].reading.latest = summaries[id].reading.recent[0] || null;
    }
  } catch {
    // 039 未迁移时 correction/reading 保持空结构
  }

  return summaries;
}

// 练习只读汇总的角色校验（X-User-Role 口径，与 bind-codes 一致；teacher 供教师端只读）
function checkPracticeReadRole(c) {
  const userRole = c.get('userRole') || 'super_admin';
  if (!['super_admin', 'org_admin', 'teacher'].includes(userRole)) {
    return c.json(error('FORBIDDEN', '无权限查看练习记录'), 403);
  }
  if (userRole === 'org_admin' && !c.get('orgId')) {
    return c.json(error('FORBIDDEN', '机构管理员缺少机构身份信息'), 403);
  }
  return null;
}

// 学伴二期③：校验 App 账号与学员的 active 绑定关系（多孩时按 student_id 逐个校验）
async function checkBinding(DB, studentId, appOpenid) {
  if (!appOpenid) return true; // 未带 openid 沿用一期口径（HMAC 服务间可信）
  const row = await DB.prepare(
    "SELECT id FROM student_app_bindings WHERE student_id = ? AND app_openid = ? AND status = 'active' LIMIT 1"
  ).bind(studentId, appOpenid).first();
  return !!row;
}

// 学伴二期④：作业 items 归一化 {vocab[], patterns[], reading_title}
function normalizeAssignmentItems(data) {
  let raw = data.items || null;
  if (!raw && data.items_json) {
    if (typeof data.items_json === 'string') {
      try { raw = JSON.parse(data.items_json); } catch { raw = null; }
    } else {
      raw = data.items_json;
    }
  }
  raw = raw && typeof raw === 'object' ? raw : {};
  const cleanList = (list) => {
    const seen = new Set();
    const out = [];
    for (const item of Array.isArray(list) ? list : []) {
      const text = typeof item === 'string' ? item.trim() : '';
      if (text && !seen.has(text.toLowerCase())) {
        seen.add(text.toLowerCase());
        out.push(text);
      }
    }
    return out;
  };
  let readingTitle = typeof raw.reading_title === 'string' ? raw.reading_title.trim() : '';
  if (!readingTitle && raw.reading) {
    readingTitle = typeof raw.reading === 'string'
      ? raw.reading.trim()
      : String(raw.reading.title || raw.reading.book_title || '').trim();
  }
  return {
    vocab: cleanList(raw.vocab),
    patterns: cleanList(raw.patterns),
    reading_title: readingTitle || null
  };
}

function serializeAssignment(row) {
  let items = { vocab: [], patterns: [], reading_title: null };
  try {
    const parsed = JSON.parse(row.items_json || '{}');
    if (parsed && typeof parsed === 'object') {
      items = {
        vocab: Array.isArray(parsed.vocab) ? parsed.vocab : [],
        patterns: Array.isArray(parsed.patterns) ? parsed.patterns : [],
        reading_title: parsed.reading_title ?? null
      };
    }
  } catch {
    // items_json 损坏时回空结构，不拖垮 study-pack
  }
  return {
    id: row.id,
    assignment_id: row.id,
    student_id: row.student_id,
    teacher_id: row.teacher_id ?? null,
    title: row.title,
    items,
    items_json: row.items_json,
    due_date: row.due_date ?? null,
    status: row.status,
    created_at: row.created_at,
    completed_at: row.completed_at ?? null
  };
}

// 学伴二期④：study-pack 只下发未完成作业（039 未迁移时降级为空数组）
async function fetchPendingAssignments(DB, studentId) {
  try {
    const rows = await DB.prepare(`
      SELECT id, student_id, teacher_id, title, items_json, due_date, status, created_at, completed_at
      FROM companion_assignments
      WHERE student_id = ? AND status = 'pending'
      ORDER BY (due_date IS NULL), due_date ASC, created_at ASC, id ASC
      LIMIT 20
    `).bind(studentId).all();
    return (rows.results || []).map(serializeAssignment);
  } catch {
    return [];
  }
}

// 学伴二期⑥：按学员教材级别映射绘本推荐级别（CEFR 口径，与绘本定级对齐）
const TEXTBOOK_LEVEL_FALLBACK = {
  'EU-S': 'Pre-A1', 'EU-L1': 'A1', 'EU-L2': 'A1+', 'EU-L3': 'A2',
  'EU-L4': 'A2+', 'EU-L5': 'B1', 'EU-L6': 'B1+'
};
const LEVEL_BY_NUMBER = { 0: 'Pre-A1', 1: 'A1', 2: 'A1+', 3: 'A2', 4: 'A2+', 5: 'B1', 6: 'B1+' };

async function buildReadingRecommendation(DB, textbookCode) {
  if (!textbookCode) {
    return {
      level: 'Pre-A1',
      textbook_code: null,
      reason: '暂无教材进度记录，按入门级（Pre-A1）推荐绘本'
    };
  }
  let level = null;
  try {
    const book = await DB.prepare('SELECT level FROM textbooks WHERE code = ?')
      .bind(textbookCode).first();
    if (book?.level && String(book.level).trim()) level = String(book.level).trim();
  } catch {
    // textbooks 表不可用时走代码映射兜底
  }
  if (!level) level = TEXTBOOK_LEVEL_FALLBACK[textbookCode.toUpperCase()] || null;
  if (!level) {
    const m = textbookCode.toUpperCase().match(/L(\d)/) || textbookCode.match(/(\d)\s*$/);
    if (m && LEVEL_BY_NUMBER[m[1]]) level = LEVEL_BY_NUMBER[m[1]];
    else if (/STARTER|-S$/i.test(textbookCode)) level = 'Pre-A1';
  }
  if (!level) level = 'A1';
  return {
    level,
    textbook_code: textbookCode,
    reason: `按当前教材 ${textbookCode}（${level}）推荐同级别绘本`
  };
}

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

  // 学伴二期③多孩：student_ids 一次为多名学员各生成一枚绑定码，同一 App 账号可逐个绑定
  const requestedIds = c.req.validated.student_ids && c.req.validated.student_ids.length > 0
    ? c.req.validated.student_ids
    : [c.req.validated.student_id];
  const studentIds = [...new Set(requestedIds)];

  const students = [];
  for (const studentId of studentIds) {
    const student = await DB.prepare(
      'SELECT id, name, english_name, organization_id FROM students WHERE id = ?'
    ).bind(studentId).first();
    if (!student) {
      return c.json(error('NOT_FOUND', `学员不存在: ${studentId}`), 404);
    }
    if (userRole === 'org_admin' && student.organization_id && student.organization_id !== contextOrgId) {
      return c.json(error('FORBIDDEN', '无权为其他机构学员生成绑定码'), 403);
    }
    students.push(student);
  }

  const nowMs = Date.now();
  const invalidatedAt = new Date(nowMs - 1000).toISOString();
  const expiresAt = new Date(nowMs + BIND_CODE_TTL_MS).toISOString();
  const createdAt = new Date(nowMs).toISOString();
  const createdBy = userRole === 'org_admin' ? `org_admin:${contextOrgId}` : userRole;

  const codes = [];
  for (const student of students) {
    // 同一学员生成新码时，旧未用有效码作废（不影响其他学员的码）
    await DB.prepare(`
      UPDATE app_bind_codes
      SET expires_at = ?
      WHERE student_id = ?
        AND used_at IS NULL
        AND datetime(expires_at) > datetime('now')
    `).bind(invalidatedAt, student.id).run();

    let generatedCode = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = generateBindCode();
      try {
        await DB.prepare(`
          INSERT INTO app_bind_codes (code, student_id, expires_at, created_by, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).bind(candidate, student.id, expiresAt, createdBy, createdAt).run();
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
    codes.push({ student_id: student.id, code: generatedCode, expires_at: expiresAt });
  }

  // 单学员旧口径 {code, expires_at} 保持不变，另附 codes 数组供多孩场景
  return c.json(success({
    code: codes[0].code,
    student_id: codes[0].student_id,
    expires_at: expiresAt,
    codes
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
    "SELECT id, app_openid, bound_at FROM student_app_bindings WHERE student_id = ? AND status = 'active' LIMIT 1"
  ).bind(student.id).first();

  // 学伴二期③多孩：同一 openid 可绑定多名学员（此处只拦同一学员被其他账号占用）；
  // 同一账号重复绑同一学员幂等成功（仍核销本次绑定码）
  if (existingBinding && existingBinding.app_openid !== appOpenid) {
    return c.json(error('ALREADY_BOUND', '该学员已绑定其他 App 账号，请先解绑'), 409);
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

  if (existingBinding) {
    return c.json(success({
      bound: true,
      already_bound: true,
      student_id: student.id,
      display_name: getDisplayName(student),
      bound_at: existingBinding.bound_at
    }));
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
 * GET /api/v1/bridge/bindings?app_openid=xxx
 * 学伴二期③多孩：列出某 App 账号当前 active 绑定的全部学员（HMAC 鉴权）
 */
bridge.get('/bindings', async (c) => {
  const appOpenid = (c.req.query('app_openid') || '').trim();
  if (!appOpenid) {
    return c.json(error('BAD_REQUEST', 'app_openid 不能为空'), 400);
  }
  const rows = await c.env.DB.prepare(`
    SELECT b.student_id, b.bound_at, s.name, s.english_name
    FROM student_app_bindings b
    JOIN students s ON s.id = b.student_id
    WHERE b.app_openid = ? AND b.status = 'active'
    ORDER BY b.bound_at ASC, b.id ASC
  `).bind(appOpenid).all();

  const bindings = [];
  for (const row of rows.results || []) {
    bindings.push({
      student_id: row.student_id,
      display_name: getDisplayName(row),
      masked_name: maskChineseName(row.name),
      textbook_code: await resolvePrimaryTextbookCode(c.env.DB, row.student_id),
      bound_at: row.bound_at
    });
  }
  return c.json(success({ bindings }));
});

/**
 * POST /api/v1/bridge/practice-report
 * 学伴二期阶段1：App 聚合回写课后练习完成情况（HMAC 鉴权）。
 * 幂等键 (student_id, class_id, practice_date)：重复上报覆盖更新，不产生重复行。
 * 只存原始分聚合（raw_avg_score / pass_rate），不存校准分。
 */
bridge.post('/practice-report', validate(practiceReportSchema), async (c) => {
  const DB = c.env.DB;
  const data = c.req.validated;

  // 日期合法性 + 不接受明显未来的练习日期（容忍 1 天时区/时钟偏差）
  const parsed = new Date(`${data.practice_date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== data.practice_date) {
    return c.json(error('BAD_REQUEST', 'practice_date 不是有效日期'), 400);
  }
  if (data.practice_date > beijingDateOffset(1)) {
    return c.json(error('BAD_REQUEST', 'practice_date 不能为未来日期'), 400);
  }

  const student = await DB.prepare('SELECT id FROM students WHERE id = ?')
    .bind(data.student_id).first();
  if (!student) {
    return c.json(error('NOT_FOUND', '学员不存在'), 404);
  }

  // class_id 可空（只回写纠音/阅读时）；带了则校验归属
  let classId = data.class_id ?? null;
  if (classId) {
    const cls = await DB.prepare('SELECT id, student_id FROM classes WHERE id = ?')
      .bind(classId).first();
    if (!cls) {
      return c.json(error('NOT_FOUND', '课程不存在'), 404);
    }
    if (cls.student_id !== data.student_id) {
      return c.json(error('BAD_REQUEST', 'class_id 不属于该学员'), 400);
    }
  }

  let existing = null;
  let record = null;
  if (classId) {
    existing = await DB.prepare(
      'SELECT id FROM companion_practice_log WHERE student_id = ? AND class_id = ? AND practice_date = ?'
    ).bind(data.student_id, classId, data.practice_date).first();

    await DB.prepare(`
      INSERT INTO companion_practice_log
        (student_id, class_id, practice_date, vocab_done, vocab_total,
         pattern_done, pattern_total, pass_rate, raw_avg_score, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      ON CONFLICT (student_id, class_id, practice_date) DO UPDATE SET
        vocab_done = excluded.vocab_done,
        vocab_total = excluded.vocab_total,
        pattern_done = excluded.pattern_done,
        pattern_total = excluded.pattern_total,
        pass_rate = excluded.pass_rate,
        raw_avg_score = excluded.raw_avg_score,
        updated_at = datetime('now')
    `).bind(
      data.student_id,
      classId,
      data.practice_date,
      data.vocab_done,
      data.vocab_total,
      data.pattern_done,
      data.pattern_total,
      data.pass_rate ?? null,
      data.raw_avg_score ?? null
    ).run();

    record = await DB.prepare(`
      SELECT student_id, class_id, practice_date, vocab_done, vocab_total,
             pattern_done, pattern_total, pass_rate, raw_avg_score, created_at, updated_at
      FROM companion_practice_log
      WHERE student_id = ? AND class_id = ? AND practice_date = ?
    `).bind(data.student_id, classId, data.practice_date).first();
  }

  // ⑤纠音词达标回写：同 (学员, 课程, 日期) 整批覆盖（幂等），词按小写去重、后到为准
  let correctionSaved = null;
  if (data.correction_words !== undefined) {
    const byWord = new Map();
    for (const item of data.correction_words) {
      byWord.set(item.word.toLowerCase(), item);
    }
    await DB.prepare(
      'DELETE FROM companion_correction_words WHERE student_id = ? AND class_id = ? AND practice_date = ?'
    ).bind(data.student_id, classId || 0, data.practice_date).run();
    for (const item of byWord.values()) {
      await DB.prepare(`
        INSERT INTO companion_correction_words
          (student_id, class_id, practice_date, word, passed, best_score, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      `).bind(
        data.student_id, classId || 0, data.practice_date,
        item.word, item.passed ? 1 : 0, item.best_score ?? null
      ).run();
    }
    correctionSaved = byWord.size;
  }

  // ⑥绘本阅读回流：同 (学员, 书, 日期) 幂等 upsert
  let readingSaved = null;
  if (data.reading) {
    const bookId = data.reading.book_id === null || data.reading.book_id === undefined
      ? null : String(data.reading.book_id).trim() || null;
    const bookTitle = data.reading.book_title ? data.reading.book_title.trim() || null : null;
    const bookKey = bookId || bookTitle;
    if (!bookKey) {
      return c.json(error('BAD_REQUEST', 'reading.book_id 与 reading.book_title 至少提供一个'), 400);
    }
    const completed = data.reading.completed === undefined ? true : data.reading.completed;
    await DB.prepare(`
      INSERT INTO companion_reading_log
        (student_id, class_id, practice_date, book_key, book_id, book_title, completed, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      ON CONFLICT (student_id, book_key, practice_date) DO UPDATE SET
        class_id = excluded.class_id,
        book_id = excluded.book_id,
        book_title = excluded.book_title,
        completed = excluded.completed,
        updated_at = datetime('now')
    `).bind(
      data.student_id, classId || 0, data.practice_date,
      bookKey, bookId, bookTitle, completed ? 1 : 0
    ).run();
    readingSaved = { book_id: bookId, book_title: bookTitle, completed };
  }

  return c.json(success({
    saved: true,
    created: classId ? !existing : false,
    record,
    correction_words_saved: correctionSaved,
    reading_saved: readingSaved
  }), classId && !existing ? 201 : 200);
});

/**
 * GET /api/v1/bridge/students/:studentId/practice-summary
 * 管理端学员详情「课后练习」只读汇总：最近一次 + 近 7 天。
 */
bridge.get('/students/:studentId/practice-summary', async (c) => {
  const denied = checkPracticeReadRole(c);
  if (denied) return denied;

  const studentIdParam = c.req.param('studentId');
  if (!/^\d+$/.test(studentIdParam) || parseInt(studentIdParam, 10) <= 0) {
    return c.json(error('BAD_REQUEST', '无效的 studentId'), 400);
  }
  const studentId = parseInt(studentIdParam, 10);

  const student = await c.env.DB.prepare(
    'SELECT id, organization_id FROM students WHERE id = ?'
  ).bind(studentId).first();
  if (!student) {
    return c.json(error('NOT_FOUND', '学员不存在'), 404);
  }
  if (c.get('userRole') === 'org_admin' && student.organization_id && student.organization_id !== c.get('orgId')) {
    return c.json(error('FORBIDDEN', '无权查看其他机构学员的练习记录'), 403);
  }

  const summaries = await fetchPracticeSummaries(c.env.DB, [studentId]);
  return c.json(success(summaries[studentId]));
});

/**
 * GET /api/v1/bridge/practice-summaries?student_ids=1,2,3
 * 教师端今日课卡批量只读汇总（最多 50 名学员），返回 { summaries: { [id]: summary } }。
 * org_admin 只返回本机构学员；teacher 沿用教师端现行口径（凭教师链接进入、无学员级绑定校验）。
 */
bridge.get('/practice-summaries', async (c) => {
  const denied = checkPracticeReadRole(c);
  if (denied) return denied;

  const raw = c.req.query('student_ids') || '';
  const ids = [...new Set(
    raw.split(',').map(v => parseInt(v.trim(), 10)).filter(v => Number.isInteger(v) && v > 0)
  )];
  if (ids.length === 0 || ids.length > 50) {
    return c.json(error('BAD_REQUEST', 'student_ids 须为 1~50 个学员 ID（逗号分隔）'), 400);
  }

  let allowedIds = ids;
  if (c.get('userRole') === 'org_admin') {
    const placeholders = ids.map(() => '?').join(', ');
    const rows = await c.env.DB.prepare(
      `SELECT id FROM students WHERE id IN (${placeholders}) AND (organization_id IS NULL OR organization_id = ?)`
    ).bind(...ids, c.get('orgId')).all();
    allowedIds = (rows.results || []).map(r => r.id);
  }

  const summaries = await fetchPracticeSummaries(c.env.DB, allowedIds);
  return c.json(success({ summaries }));
});

/**
 * POST /api/v1/bridge/assignments
 * 学伴二期④：教师端/管理端布置作业（浏览器直连，X-User-Role 口径，路由内角色/机构校验）
 * body: {student_id, teacher_id?, title?, items:{vocab[],patterns[],reading_title}, due_date?}
 */
bridge.post('/assignments', validate(createAssignmentSchema), async (c) => {
  const denied = checkPracticeReadRole(c);
  if (denied) return denied;
  const DB = c.env.DB;
  const data = c.req.validated;

  if (data.due_date) {
    const parsed = new Date(`${data.due_date}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== data.due_date) {
      return c.json(error('BAD_REQUEST', 'due_date 不是有效日期'), 400);
    }
  }

  const student = await DB.prepare('SELECT id, organization_id FROM students WHERE id = ?')
    .bind(data.student_id).first();
  if (!student) {
    return c.json(error('NOT_FOUND', '学员不存在'), 404);
  }
  if (c.get('userRole') === 'org_admin' && student.organization_id && student.organization_id !== c.get('orgId')) {
    return c.json(error('FORBIDDEN', '无权为其他机构学员布置作业'), 403);
  }

  let teacherId = data.teacher_id ?? null;
  if (teacherId) {
    try {
      const teacher = await DB.prepare('SELECT id FROM teachers WHERE id = ?').bind(teacherId).first();
      if (!teacher) {
        return c.json(error('NOT_FOUND', '教师不存在'), 404);
      }
    } catch {
      teacherId = null; // teachers 表不可用的环境不阻断布置
    }
  }

  const items = normalizeAssignmentItems(data);
  if (items.vocab.length === 0 && items.patterns.length === 0 && !items.reading_title) {
    return c.json(error('BAD_REQUEST', '作业内容不能为空（生词/句型/绘本标题至少一项）'), 400);
  }

  const inserted = await DB.prepare(`
    INSERT INTO companion_assignments (student_id, teacher_id, title, items_json, due_date, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', datetime('now'))
    RETURNING id, student_id, teacher_id, title, items_json, due_date, status, created_at, completed_at
  `).bind(
    data.student_id,
    teacherId,
    data.title || '老师作业',
    JSON.stringify(items),
    data.due_date ?? null
  ).first();

  return c.json(success({ assignment: serializeAssignment(inserted) }), 201);
});

/**
 * GET /api/v1/bridge/assignments?student_id=&teacher_id=&status=&limit=
 * 学伴二期④：作业列表（教师端/管理端，浏览器直连）；student_id 与 teacher_id 至少一个
 */
bridge.get('/assignments', async (c) => {
  const denied = checkPracticeReadRole(c);
  if (denied) return denied;
  const DB = c.env.DB;

  const studentIdRaw = c.req.query('student_id');
  const teacherIdRaw = c.req.query('teacher_id');
  const studentId = studentIdRaw ? parseInt(studentIdRaw, 10) : null;
  const teacherId = teacherIdRaw ? parseInt(teacherIdRaw, 10) : null;
  if ((!studentId || studentId <= 0) && (!teacherId || teacherId <= 0)) {
    return c.json(error('BAD_REQUEST', 'student_id 或 teacher_id 至少提供一个'), 400);
  }
  const status = c.req.query('status') || 'all';
  if (!['all', 'pending', 'completed', 'cancelled'].includes(status)) {
    return c.json(error('BAD_REQUEST', 'status 须为 pending/completed/cancelled/all'), 400);
  }
  const limitRaw = parseInt(c.req.query('limit') || '20', 10);
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 50) : 20;

  if (studentId && c.get('userRole') === 'org_admin') {
    const student = await DB.prepare('SELECT id, organization_id FROM students WHERE id = ?')
      .bind(studentId).first();
    if (!student) {
      return c.json(error('NOT_FOUND', '学员不存在'), 404);
    }
    if (student.organization_id && student.organization_id !== c.get('orgId')) {
      return c.json(error('FORBIDDEN', '无权查看其他机构学员的作业'), 403);
    }
  }

  const conditions = [];
  const params = [];
  if (studentId) { conditions.push('student_id = ?'); params.push(studentId); }
  if (teacherId) { conditions.push('teacher_id = ?'); params.push(teacherId); }
  if (status !== 'all') { conditions.push('status = ?'); params.push(status); }

  const rows = await DB.prepare(`
    SELECT id, student_id, teacher_id, title, items_json, due_date, status, created_at, completed_at
    FROM companion_assignments
    WHERE ${conditions.join(' AND ')}
    ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'completed' THEN 1 ELSE 2 END,
             (due_date IS NULL), due_date ASC, created_at DESC, id DESC
    LIMIT ?
  `).bind(...params, limit).all();

  return c.json(success({ assignments: (rows.results || []).map(serializeAssignment) }));
});

/**
 * POST /api/v1/bridge/assignments/:id/cancel
 * 学伴二期④：撤下未完成作业（浏览器直连；已撤下幂等、已完成 409）
 */
bridge.post('/assignments/:id/cancel', async (c) => {
  const denied = checkPracticeReadRole(c);
  if (denied) return denied;
  const DB = c.env.DB;
  const id = parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id <= 0) {
    return c.json(error('BAD_REQUEST', '无效的作业 id'), 400);
  }
  const row = await DB.prepare(
    'SELECT id, student_id, teacher_id, title, items_json, due_date, status, created_at, completed_at FROM companion_assignments WHERE id = ?'
  ).bind(id).first();
  if (!row) {
    return c.json(error('NOT_FOUND', '作业不存在'), 404);
  }
  if (row.status === 'completed') {
    return c.json(error('ALREADY_COMPLETED', '作业已完成，不能撤下'), 409);
  }
  if (row.status === 'pending') {
    await DB.prepare("UPDATE companion_assignments SET status = 'cancelled' WHERE id = ? AND status = 'pending'")
      .bind(id).run();
    row.status = 'cancelled';
  }
  return c.json(success({ assignment: serializeAssignment(row) }));
});

/**
 * POST /api/v1/bridge/assignment-complete
 * 学伴二期④：App 回写作业完成（HMAC 鉴权，assignment_id 幂等：重复完成仍成功）
 * body: {assignment_id, student_id?, app_openid?}；带 student_id/openid 时校验归属与绑定
 */
bridge.post('/assignment-complete', validate(assignmentCompleteSchema), async (c) => {
  const DB = c.env.DB;
  const { assignment_id: assignmentId, student_id: studentId, app_openid: appOpenid } = c.req.validated;

  const row = await DB.prepare(
    'SELECT id, student_id, teacher_id, title, items_json, due_date, status, created_at, completed_at FROM companion_assignments WHERE id = ?'
  ).bind(assignmentId).first();
  if (!row) {
    return c.json(error('NOT_FOUND', '作业不存在'), 404);
  }
  if (studentId && studentId !== row.student_id) {
    return c.json(error('BAD_REQUEST', 'assignment_id 不属于该学员'), 400);
  }
  if (!(await checkBinding(DB, row.student_id, appOpenid))) {
    return c.json(error('NOT_BOUND', '该 App 账号未绑定此学员'), 403);
  }
  if (row.status === 'cancelled') {
    return c.json(error('ASSIGNMENT_CANCELLED', '作业已被老师撤下'), 409);
  }

  const alreadyCompleted = row.status === 'completed';
  if (!alreadyCompleted) {
    await DB.prepare(
      "UPDATE companion_assignments SET status = 'completed', completed_at = datetime('now') WHERE id = ? AND status = 'pending'"
    ).bind(assignmentId).run();
  }
  const updated = await DB.prepare(
    'SELECT id, student_id, teacher_id, title, items_json, due_date, status, created_at, completed_at FROM companion_assignments WHERE id = ?'
  ).bind(assignmentId).first();

  return c.json(success({
    completed: true,
    already_completed: alreadyCompleted,
    assignment: serializeAssignment(updated)
  }));
});

/**
 * 学伴包聚合（③多孩：student_id 指定学员；带 app_openid 时校验绑定关系）
 * 路由：GET /students/:studentId/study-pack（路径版，一期口径）
 *       GET /study-pack?student_id=&app_openid=（参数版，多孩切换用）
 * 两版响应一致；另含④assignments[]（未完成）与⑥reading_recommendation
 */
async function handleStudyPack(c, studentId) {
  const DB = c.env.DB;

  // 参数版/路径版 student_id 一致性 + 绑定关系校验（未带 openid 沿用一期 HMAC 口径）
  const queryStudentId = c.req.query('student_id');
  if (queryStudentId && parseInt(queryStudentId, 10) !== studentId) {
    return c.json(error('BAD_REQUEST', 'student_id 与路径学员不一致'), 400);
  }
  const appOpenid = (c.req.query('app_openid') || '').trim() || null;
  if (!(await checkBinding(DB, studentId, appOpenid))) {
    return c.json(error('NOT_BOUND', '该 App 账号未绑定此学员'), 403);
  }

  const student = await DB.prepare(
    'SELECT id, name, english_name, total_hours, used_hours FROM students WHERE id = ?'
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
    SELECT c.id, c.date, c.start_time, c.teacher_id,
           COALESCE(NULLIF(TRIM(t.name), ''), c.teacher) AS teacher_name,
           c.textbook_code, c.unit_number, c.page_from, c.page_to,
           c.fb_lesson_level, c.fb_unit, c.fb_vocab, c.fb_patterns, c.fb_pronunciation_errors,
           c.fb_homework, c.fb_next_preview
    FROM classes c
    LEFT JOIN teachers t ON t.id = c.teacher_id
    WHERE c.student_id = ? AND c.status = 'scheduled' AND c.date >= ?
    ORDER BY c.date ASC, COALESCE(c.start_time, '') ASC, c.id ASC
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
      // 学伴二期阶段2：下节课时间（北京时间本地 ISO，无 start_time 时为 null）与老师
      scheduled_at: formatScheduledAt(nextScheduledClass.date, nextScheduledClass.start_time),
      start_time: nextScheduledClass.start_time ?? null,
      teacher_id: nextScheduledClass.teacher_id ?? null,
      teacher_name: nextScheduledClass.teacher_name ?? null,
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
      scheduled_at: null,
      start_time: null,
      teacher_id: null,
      teacher_name: null,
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
  // 学伴二期④未完成作业 + ⑥按教材级别推荐绘本级别
  const assignments = await fetchPendingAssignments(DB, studentId);
  const readingRecommendation = await buildReadingRecommendation(DB, primaryTextbookCode);

  return c.json(success({
    student_id: student.id,
    student_summary: {
      student_id: student.id,
      display_name: getDisplayName(student),
      textbook_code: primaryTextbookCode,
      // 学伴二期阶段2：剩余课时。沿用现有口径 total_hours - used_hours（students.js 同式）；
      // 25 分钟课在完课扣课时时已按 0.66 系数计入 used_hours，此处不再二次折算。
      remaining_lessons: r2((student.total_hours || 0) - (student.used_hours || 0)),
      remaining_hours: r2((student.total_hours || 0) - (student.used_hours || 0))
    },
    last_class: lastClass,
    next_class: nextClass,
    assignments,
    reading_recommendation: readingRecommendation,
    data_version: lastCompletedClass ? lastCompletedClass.updated_at : null
  }));
}

bridge.get('/students/:studentId/study-pack', async (c) => {
  const studentIdParam = c.req.param('studentId');
  if (!/^\d+$/.test(studentIdParam) || parseInt(studentIdParam, 10) <= 0) {
    return c.json(error('BAD_REQUEST', '无效的 studentId'), 400);
  }
  return handleStudyPack(c, parseInt(studentIdParam, 10));
});

// 学伴二期③多孩参数版：GET /api/v1/bridge/study-pack?student_id=&app_openid=
bridge.get('/study-pack', async (c) => {
  const raw = c.req.query('student_id') || '';
  if (!/^\d+$/.test(raw) || parseInt(raw, 10) <= 0) {
    return c.json(error('BAD_REQUEST', 'student_id 须为正整数'), 400);
  }
  return handleStudyPack(c, parseInt(raw, 10));
});

export default bridge;
