-- Stage 2 Upgrades: 14 units per subject (70 total), Image Library, Mock Test Instructions & Announcement Images

CREATE TABLE IF NOT EXISTS images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  alt_text TEXT DEFAULT '',
  file_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT DEFAULT 'image/jpeg',
  size_bytes INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

ALTER TABLE mock_tests ADD COLUMN instructions TEXT DEFAULT '';
ALTER TABLE test_results ADD COLUMN score REAL DEFAULT 0;
ALTER TABLE announcements ADD COLUMN image_key TEXT DEFAULT '';

-- Seed 14 units for each of the 5 MBA Semester 1 subjects (70 units total)
WITH RECURSIVE nums(n) AS (
  SELECT 1
  UNION ALL
  SELECT n + 1 FROM nums WHERE n < 14
)
INSERT OR IGNORE INTO units (id, subject_id, unit_number, title, review_questions)
SELECT
  (s.id - 1) * 14 + nums.n AS id,
  s.id AS subject_id,
  nums.n AS unit_number,
  'Unit ' || nums.n || ' — Core Concepts & Case Study' AS title,
  '[]' AS review_questions
FROM subjects s
CROSS JOIN nums
WHERE s.id BETWEEN 1 AND 5;

-- Seed a default full-length mock test
INSERT OR IGNORE INTO mock_tests (id, title, subject_id, question_count, duration_minutes, marks_per_question, negative_marking, instructions, is_active)
VALUES (
  1,
  'LPU MBA Semester 1 — Full Practice Mock Test',
  NULL,
  30,
  45,
  2,
  0.5,
  'Read all questions carefully. Each correct answer carries +2 marks; wrong answers carry -0.5 negative marking. Unattempted questions carry 0 marks.',
  1
);
