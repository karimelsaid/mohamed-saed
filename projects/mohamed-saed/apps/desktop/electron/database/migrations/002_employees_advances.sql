-- =========================================================================
-- 002: الموظفون والسلف (Employees & Salary Advances)
-- =========================================================================

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT,
  job_title TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS employee_advances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  advance_number TEXT NOT NULL UNIQUE,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  amount REAL NOT NULL,
  paid_amount REAL NOT NULL DEFAULT 0,
  description TEXT,
  cash_session_id INTEGER REFERENCES cash_sessions(id),
  status TEXT NOT NULL DEFAULT 'OPEN', -- 'OPEN', 'SETTLED'
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS employee_advance_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  advance_id INTEGER NOT NULL REFERENCES employee_advances(id),
  amount REAL NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'CASH',
  notes TEXT,
  cash_session_id INTEGER REFERENCES cash_sessions(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_employee_advances_employee ON employee_advances(employee_id);
CREATE INDEX IF NOT EXISTS idx_employee_advances_status ON employee_advances(status);
