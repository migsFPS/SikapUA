CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('student', 'teacher')) DEFAULT 'student',
  email_verified SMALLINT NOT NULL DEFAULT 0 CHECK(email_verified IN (0, 1)),
  sensitive_data_encrypted TEXT,
  created_at DOUBLE PRECISION NOT NULL,
  updated_at DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at DOUBLE PRECISION NOT NULL,
  used_at DOUBLE PRECISION DEFAULT NULL,
  created_at DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at DOUBLE PRECISION NOT NULL,
  used_at DOUBLE PRECISION DEFAULT NULL,
  created_at DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS authentication_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_persistent SMALLINT NOT NULL DEFAULT 0 CHECK(is_persistent IN (0, 1)),
  expires_at DOUBLE PRECISION NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  created_at DOUBLE PRECISION NOT NULL,
  last_active_at DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS security_logs (
  id SERIAL PRIMARY KEY,
  event_type TEXT NOT NULL,
  user_id INTEGER,
  email TEXT,
  ip_address TEXT,
  details TEXT,
  created_at DOUBLE PRECISION NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_email_verif_token_hash ON email_verification_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_email_verif_user_id ON email_verification_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_pw_reset_token_hash ON password_reset_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_pw_reset_user_id ON password_reset_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON authentication_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON authentication_sessions(expires_at);

CREATE TABLE IF NOT EXISTS flashcard_sets (
  id SERIAL PRIMARY KEY,
  share_code TEXT NOT NULL UNIQUE,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  created_at DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS flashcards (
  id SERIAL PRIMARY KEY,
  set_id INTEGER NOT NULL REFERENCES flashcard_sets(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  definition TEXT NOT NULL,
  answer TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_flashcard_sets_owner ON flashcard_sets(owner_id);
CREATE INDEX IF NOT EXISTS idx_flashcards_set ON flashcards(set_id);

CREATE TABLE IF NOT EXISTS quizzes (
  id SERIAL PRIMARY KEY,
  share_token TEXT NOT NULL UNIQUE,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  topic TEXT NOT NULL,
  time_limit_minutes INTEGER NOT NULL,
  passing_score INTEGER NOT NULL,
  max_violations INTEGER NOT NULL,
  allow_retake INTEGER NOT NULL DEFAULT 0,
  questions_per_attempt INTEGER,
  created_at DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS quiz_questions (
  id SERIAL PRIMARY KEY,
  quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  question TEXT NOT NULL,
  correct_answer TEXT NOT NULL,
  wrong_1 TEXT NOT NULL,
  wrong_2 TEXT NOT NULL,
  wrong_3 TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id SERIAL PRIMARY KEY,
  quiz_id INTEGER NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at DOUBLE PRECISION NOT NULL,
  submitted_at DOUBLE PRECISION,
  presentation_json TEXT NOT NULL,
  answers_json TEXT NOT NULL DEFAULT '{}',
  score INTEGER,
  total INTEGER,
  percent INTEGER,
  passed INTEGER,
  violations INTEGER NOT NULL DEFAULT 0,
  submit_reason TEXT,
  late INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_quizzes_owner ON quizzes(owner_id);
CREATE INDEX IF NOT EXISTS idx_quiz_questions_quiz ON quiz_questions(quiz_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_quiz ON quiz_attempts(quiz_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_student ON quiz_attempts(student_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_attempts_open ON quiz_attempts(quiz_id, student_id) WHERE submitted_at IS NULL;
