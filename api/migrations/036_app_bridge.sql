-- ============================================
-- 036_app_bridge.sql
-- SunnyBridge App 学伴桥接：绑定码与学员账号绑定表
-- ============================================

-- ========================================
-- 1. app_bind_codes: 一次性绑定码
-- ========================================
CREATE TABLE IF NOT EXISTS app_bind_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,               -- 6 位绑定码（不含 0/O/1/I）
  student_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,                -- ISO 8601 UTC 过期时间
  used_at TEXT,                            -- 核销时间（未核销为 NULL）
  created_by TEXT,                         -- 创建方角色/标识
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_app_bind_codes_student ON app_bind_codes(student_id);
CREATE INDEX IF NOT EXISTS idx_app_bind_codes_expires ON app_bind_codes(expires_at);

-- ========================================
-- 2. student_app_bindings: 学员与 App 绑定关系
-- ========================================
CREATE TABLE IF NOT EXISTS student_app_bindings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  app_openid TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'unbound')),
  bound_at TEXT NOT NULL DEFAULT (datetime('now')),
  unbound_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

-- 同一 student_id 只允许存在一条 active 绑定
CREATE UNIQUE INDEX IF NOT EXISTS idx_student_app_bindings_active_student
  ON student_app_bindings(student_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_student_app_bindings_openid_status
  ON student_app_bindings(app_openid, status);
