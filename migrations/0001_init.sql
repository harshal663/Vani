-- purpose: Idempotent initial D1 SQLite schema for Vani sessions, intake, immutable prescriptions, teach-back, and audit.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_version (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS clinic (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  passcode_hash TEXT NOT NULL,
  retention_days INTEGER NOT NULL DEFAULT 30,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS doctor (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL REFERENCES clinic(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL REFERENCES clinic(id) ON DELETE CASCADE,
  doctor_id TEXT NOT NULL REFERENCES doctor(id) ON DELETE CASCADE,
  patient_label TEXT NOT NULL DEFAULT 'OPD Patient',
  token_hash TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'mr-IN' CHECK (lang IN ('mr-IN', 'hi-IN', 'en-IN')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked', 'closed')),
  consent_version TEXT,
  consent_at INTEGER,
  dictionary_version TEXT NOT NULL,
  template_version TEXT NOT NULL,
  stt_seconds_used REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS intake (
  session_id TEXT PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE,
  transcript_mr TEXT NOT NULL DEFAULT '',
  chief_complaint TEXT NOT NULL DEFAULT '',
  answers_json TEXT NOT NULL DEFAULT '{}',
  brief_text TEXT NOT NULL DEFAULT '',
  translated INTEGER NOT NULL DEFAULT 0 CHECK (translated IN (0, 1)),
  translation_label TEXT NOT NULL DEFAULT '',
  patient_reported_disclaimer TEXT NOT NULL DEFAULT '',
  used_tap_fallback INTEGER NOT NULL DEFAULT 0 CHECK (used_tap_fallback IN (0, 1)),
  transcript_raw TEXT NOT NULL DEFAULT '',
  transcript_norm TEXT NOT NULL DEFAULT '',
  lang_detected TEXT,
  fields_json TEXT NOT NULL DEFAULT '{}',
  chips_json TEXT NOT NULL DEFAULT '[]',
  clean_mr TEXT NOT NULL DEFAULT '',
  clean_source TEXT CHECK (clean_source IN ('llm', 'rules', 'rules-short') OR clean_source IS NULL),
  checks_json TEXT NOT NULL DEFAULT '{"pass":true,"failures":[]}',
  refine_model TEXT,
  refine_prompt_v TEXT,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'recorded' CHECK (
    state IN (
      'recorded',
      'transcribed',
      'refined',
      'awaiting_confirm',
      'confirmed',
      'edited',
      'rejected',
      'timed_out',
      'delivered'
    )
  ),
  rev INTEGER NOT NULL DEFAULT 0,
  retries INTEGER NOT NULL DEFAULT 0,
  badge TEXT CHECK (badge IN ('confirmed', 'edited', 'unconfirmed') OR badge IS NULL),
  confirm_decision TEXT CHECK (confirm_decision IN ('approve', 'edit', 'reject') OR confirm_decision IS NULL),
  confirmed_at INTEGER,
  edits_json TEXT NOT NULL DEFAULT '[]',
  brief_en TEXT,
  translate_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    translate_status IN ('ready', 'pending', 'unavailable', 'unavailable_mismatch')
  ),
  translate_provider TEXT,
  urgent_flags_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rx_version (
  session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  locked_at INTEGER NOT NULL,
  locked_by TEXT NOT NULL,
  dictionary_version TEXT NOT NULL,
  template_version TEXT NOT NULL,
  acknowledged_warnings_json TEXT NOT NULL DEFAULT '[]',
  amendment_reason TEXT,
  trigger_source TEXT NOT NULL DEFAULT 'tap' CHECK (trigger_source IN ('tap', 'ctrl_enter')),
  marathi_lines_json TEXT NOT NULL DEFAULT '[]',
  dictation_raw TEXT,
  summary_400 TEXT,
  summary_source TEXT CHECK (summary_source IN ('deterministic') OR summary_source IS NULL),
  PRIMARY KEY (session_id, version),
  UNIQUE (session_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS rx_item (
  session_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  idx INTEGER NOT NULL,
  drug_id TEXT NOT NULL,
  drug_name TEXT NOT NULL,
  strength TEXT NOT NULL,
  form TEXT NOT NULL,
  dose_per_intake REAL NOT NULL DEFAULT 1,
  slots_json TEXT NOT NULL,
  food TEXT NOT NULL CHECK (food IN ('before', 'after', 'with', 'empty')),
  days INTEGER,
  prn INTEGER NOT NULL DEFAULT 0 CHECK (prn IN (0, 1)),
  note TEXT,
  PRIMARY KEY (session_id, version, idx),
  FOREIGN KEY (session_id, version) REFERENCES rx_version(session_id, version) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS teachback (
  session_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  item_idx INTEGER NOT NULL,
  drug_name TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  answer_slots_json TEXT NOT NULL,
  answer_food TEXT CHECK (answer_food IN ('before', 'after', 'with', 'empty') OR answer_food IS NULL),
  pass INTEGER NOT NULL CHECK (pass IN (0, 1)),
  wrong_fields_json TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 1,
  outcome TEXT NOT NULL CHECK (outcome IN ('pass', 'pass_after_replay', 'retry_once', 'needs_human')),
  feedback_mr TEXT NOT NULL,
  needs_human INTEGER NOT NULL DEFAULT 0 CHECK (needs_human IN (0, 1)),
  at INTEGER NOT NULL,
  PRIMARY KEY (session_id, version, item_idx, attempt),
  FOREIGN KEY (session_id, version) REFERENCES rx_version(session_id, version) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  clinic_id TEXT,
  session_id TEXT REFERENCES session(id) ON DELETE CASCADE,
  actor_role TEXT CHECK (actor_role IN ('doctor', 'patient', 'system') OR actor_role IS NULL),
  actor_id TEXT,
  event TEXT NOT NULL,
  reason_code TEXT,
  at INTEGER NOT NULL,
  meta_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_doctor_clinic ON doctor(clinic_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_session_token_hash ON session(token_hash);
CREATE INDEX IF NOT EXISTS idx_session_clinic_created ON session(clinic_id, created_at);
CREATE INDEX IF NOT EXISTS idx_session_expires ON session(expires_at);
CREATE INDEX IF NOT EXISTS idx_intake_state ON intake(state);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rx_version_idempotency ON rx_version(session_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_teachback_session_version ON teachback(session_id, version);
CREATE INDEX IF NOT EXISTS idx_audit_clinic_at ON audit(clinic_id, at);
CREATE INDEX IF NOT EXISTS idx_audit_session_at ON audit(session_id, at);
CREATE INDEX IF NOT EXISTS idx_audit_event_at ON audit(event, at);

CREATE TRIGGER IF NOT EXISTS trg_rx_version_immutable_update
BEFORE UPDATE ON rx_version
BEGIN
  SELECT RAISE(ABORT, 'rx_version rows are immutable once locked');
END;

CREATE TRIGGER IF NOT EXISTS trg_rx_item_immutable_update
BEFORE UPDATE ON rx_item
BEGIN
  SELECT RAISE(ABORT, 'rx_item rows are immutable once locked');
END;

INSERT OR IGNORE INTO schema_version (version, name, applied_at)
VALUES (1, '0001_init', CAST(strftime('%s', 'now') AS INTEGER));
