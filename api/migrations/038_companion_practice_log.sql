-- ============================================
-- 038_companion_practice_log.sql
-- 学伴二期阶段1：App 课后练习完成情况回流 CRM
-- 只存原始分聚合（raw_avg_score / pass_rate），不存校准分；模拟评测不计（App 侧聚合时剔除）
-- 幂等键：(student_id, class_id, practice_date)，重复上报走 UPSERT 覆盖
-- 注：037 已用于 teacher_payments.status 'partial' 修复，故本迁移编号 038
-- ============================================

CREATE TABLE IF NOT EXISTS companion_practice_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  practice_date TEXT NOT NULL
    CHECK (practice_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'), -- YYYY-MM-DD（北京时间）
  vocab_done INTEGER NOT NULL DEFAULT 0 CHECK (vocab_done >= 0),
  vocab_total INTEGER NOT NULL DEFAULT 0 CHECK (vocab_total >= 0),
  pattern_done INTEGER NOT NULL DEFAULT 0 CHECK (pattern_done >= 0),
  pattern_total INTEGER NOT NULL DEFAULT 0 CHECK (pattern_total >= 0),
  pass_rate REAL CHECK (pass_rate IS NULL OR (pass_rate >= 0 AND pass_rate <= 1)),        -- 达标率 0~1
  raw_avg_score REAL CHECK (raw_avg_score IS NULL OR (raw_avg_score >= 0 AND raw_avg_score <= 100)), -- 原始分均分 0~100
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (vocab_done <= vocab_total),
  CHECK (pattern_done <= pattern_total),
  UNIQUE (student_id, class_id, practice_date),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_companion_practice_student_date
  ON companion_practice_log(student_id, practice_date DESC);

CREATE INDEX IF NOT EXISTS idx_companion_practice_class
  ON companion_practice_log(class_id);
