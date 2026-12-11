-- ============================================
-- 039_companion_assignments.sql
-- 学伴二期 3-6：老师作业 + 纠音词回写 + 绘本阅读回流
-- ③多孩绑定无需新表（036 student_app_bindings 已按 1 对多建，
--   唯一索引只限制同一学员一条 active，不限制同一 openid 绑多学员）
-- ④companion_assignments：教师布置、App 经 study-pack 取未完成作业、
--   完成后经 POST /bridge/assignment-complete 幂等回写
-- ⑤companion_correction_words：practice-report 的 correction_words 落表，
--   供管理端/教师端显示达标与待复查（未达标）清单
-- ⑥companion_reading_log：practice-report 的 reading 落表，
--   供管理端显示最近阅读；推荐级别由 study-pack 按教材级别映射（无表）
-- 全部 CREATE TABLE IF NOT EXISTS，可重跑
-- ============================================

-- ④ 老师作业
CREATE TABLE IF NOT EXISTS companion_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  teacher_id INTEGER,
  title TEXT NOT NULL DEFAULT '老师作业',
  items_json TEXT NOT NULL DEFAULT '{}',   -- {"vocab":[],"patterns":[],"reading_title":null}
  due_date TEXT
    CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_companion_assignments_student_status
  ON companion_assignments(student_id, status, due_date);

CREATE INDEX IF NOT EXISTS idx_companion_assignments_teacher
  ON companion_assignments(teacher_id, created_at DESC);

-- ⑤ 纠音词回写（class_id=0 表示上报时未带课程，哨兵值保证唯一键可去重）
CREATE TABLE IF NOT EXISTS companion_correction_words (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL DEFAULT 0,
  practice_date TEXT NOT NULL
    CHECK (practice_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  word TEXT NOT NULL,
  passed INTEGER NOT NULL DEFAULT 0 CHECK (passed IN (0, 1)),
  best_score REAL CHECK (best_score IS NULL OR (best_score >= 0 AND best_score <= 100)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, class_id, practice_date, word),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_companion_correction_student_date
  ON companion_correction_words(student_id, practice_date DESC);

-- ⑥ 绘本阅读回流（book_key = book_id 或书名，作幂等键；class_id=0 同上哨兵）
CREATE TABLE IF NOT EXISTS companion_reading_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL DEFAULT 0,
  practice_date TEXT NOT NULL
    CHECK (practice_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  book_key TEXT NOT NULL,
  book_id TEXT,
  book_title TEXT,
  completed INTEGER NOT NULL DEFAULT 1 CHECK (completed IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, book_key, practice_date),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_companion_reading_student_date
  ON companion_reading_log(student_id, practice_date DESC);
