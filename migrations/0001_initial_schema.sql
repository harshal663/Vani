-- VANI D1 Migration 0001: Initial core schema
-- Enforces foreign keys, unique constraints, revision tracking, immutable approved versions,
-- hashed tokens/credentials, and zero storage of raw patient audio.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS clinic (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT 'IN-MH',
  retention_days INTEGER NOT NULL DEFAULT 30,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS doctor (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  registration_label TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  FOREIGN KEY (clinic_id) REFERENCES clinic(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS doctor_auth (
  doctor_id TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL DEFAULT 100000,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (doctor_id) REFERENCES doctor(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS doctor_auth_token (
  id TEXT PRIMARY KEY,
  doctor_id TEXT NOT NULL,
  clinic_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (doctor_id) REFERENCES doctor(id) ON DELETE CASCADE,
  FOREIGN KEY (clinic_id) REFERENCES clinic(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS consent_version (
  version TEXT PRIMARY KEY,
  language_code TEXT NOT NULL,
  title TEXT NOT NULL,
  summary_marathi TEXT NOT NULL,
  summary_english TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL,
  doctor_id TEXT NOT NULL,
  patient_label TEXT NOT NULL,
  preferred_language TEXT NOT NULL DEFAULT 'mr-IN',
  patient_token_hash TEXT NOT NULL UNIQUE,
  patient_state TEXT NOT NULL DEFAULT 'CONSENT_PENDING',
  doctor_state TEXT,
  agent_state TEXT NOT NULL DEFAULT 'NOT_STARTED',
  consent_granted INTEGER NOT NULL DEFAULT 0,
  consent_version TEXT,
  consent_granted_at TEXT,
  human_assistance_required INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  retention_until TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (clinic_id) REFERENCES clinic(id) ON DELETE CASCADE,
  FOREIGN KEY (doctor_id) REFERENCES doctor(id) ON DELETE CASCADE,
  FOREIGN KEY (consent_version) REFERENCES consent_version(version)
);

CREATE TABLE IF NOT EXISTS patient_draft (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE,
  current_revision INTEGER NOT NULL DEFAULT 0,
  draft_status TEXT NOT NULL DEFAULT 'DRAFT',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS patient_draft_revision (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  draft_status TEXT NOT NULL,
  original_marathi_transcript TEXT NOT NULL,
  interpreted_marathi_note TEXT NOT NULL,
  chief_complaint TEXT,
  symptoms_json TEXT NOT NULL,
  duration_text TEXT,
  allergies_json TEXT NOT NULL,
  current_medicines_json TEXT NOT NULL,
  unknown_fields_json TEXT NOT NULL,
  warnings_json TEXT NOT NULL,
  operation_applied TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (draft_id, revision),
  FOREIGN KEY (draft_id) REFERENCES patient_draft(id) ON DELETE CASCADE,
  FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS intake (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE,
  draft_id TEXT NOT NULL,
  approved_draft_revision INTEGER NOT NULL,
  approved_marathi_note TEXT NOT NULL,
  original_marathi_transcript TEXT NOT NULL,
  english_clinical_brief TEXT,
  translation_status TEXT NOT NULL,
  translation_provider_mode TEXT NOT NULL,
  structured_summary_json TEXT NOT NULL,
  idempotency_key TEXT,
  approved_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE,
  FOREIGN KEY (draft_id) REFERENCES patient_draft(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS prescription_draft (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE,
  current_revision INTEGER NOT NULL DEFAULT 0,
  draft_status TEXT NOT NULL DEFAULT 'DRAFT',
  based_on_rx_version_number INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS prescription_draft_revision (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  draft_status TEXT NOT NULL,
  raw_dictation_text TEXT NOT NULL,
  items_json TEXT NOT NULL,
  validation_level TEXT NOT NULL,
  validation_issues_json TEXT NOT NULL,
  acknowledged_warning_ids_json TEXT NOT NULL,
  operation_json TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (draft_id, revision),
  FOREIGN KEY (draft_id) REFERENCES prescription_draft(id) ON DELETE CASCADE,
  FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rx_version (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  version_number INTEGER NOT NULL,
  approved_by_doctor_id TEXT NOT NULL,
  approved_from_draft_revision INTEGER NOT NULL,
  amendment_reason TEXT,
  template_version TEXT NOT NULL,
  dictionary_version TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  acknowledged_warning_ids_json TEXT NOT NULL,
  marathi_instructions_json TEXT NOT NULL,
  marathi_full_summary TEXT NOT NULL,
  idempotency_key TEXT,
  is_latest INTEGER NOT NULL DEFAULT 1,
  approved_at TEXT NOT NULL,
  UNIQUE (session_id, version_number),
  UNIQUE (session_id, idempotency_key),
  FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE,
  FOREIGN KEY (approved_by_doctor_id) REFERENCES doctor(id)
);

CREATE TABLE IF NOT EXISTS rx_item (
  id TEXT PRIMARY KEY,
  rx_version_id TEXT NOT NULL,
  item_order INTEGER NOT NULL,
  medicine_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  strength TEXT NOT NULL,
  medicine_form TEXT NOT NULL,
  prescribed_quantity REAL NOT NULL,
  quantity_unit TEXT NOT NULL,
  frequency TEXT NOT NULL,
  timing_json TEXT NOT NULL,
  food_relation TEXT NOT NULL,
  duration_value REAL NOT NULL,
  duration_unit TEXT NOT NULL,
  special_instructions TEXT,
  dictionary_version TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  raw_segment TEXT NOT NULL,
  FOREIGN KEY (rx_version_id) REFERENCES rx_version(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS teachback_session (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  rx_version_id TEXT NOT NULL,
  rx_version_number INTEGER NOT NULL,
  agent_state TEXT NOT NULL,
  current_question_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  invalidated_by_rx_version_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE,
  FOREIGN KEY (rx_version_id) REFERENCES rx_version(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS teachback_question (
  id TEXT PRIMARY KEY,
  teachback_session_id TEXT NOT NULL,
  rx_item_id TEXT NOT NULL,
  question_order INTEGER NOT NULL,
  category TEXT NOT NULL,
  medicine_display_name TEXT NOT NULL,
  question_text_marathi TEXT NOT NULL,
  approved_instruction_marathi TEXT NOT NULL,
  expected_answer_json TEXT NOT NULL,
  touch_options_json TEXT NOT NULL,
  template_id TEXT NOT NULL,
  template_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (teachback_session_id) REFERENCES teachback_session(id) ON DELETE CASCADE,
  FOREIGN KEY (rx_item_id) REFERENCES rx_item(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS teachback_attempt (
  id TEXT PRIMARY KEY,
  teachback_session_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  attempt_number INTEGER NOT NULL,
  input_mode TEXT NOT NULL,
  normalized_answer_summary TEXT NOT NULL,
  outcome TEXT NOT NULL,
  recognition_confidence REAL,
  idempotency_key TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (question_id, idempotency_key),
  FOREIGN KEY (teachback_session_id) REFERENCES teachback_session(id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES teachback_question(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS share_token (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  clinic_id TEXT NOT NULL,
  created_by_doctor_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL DEFAULT 'caregiver_readonly',
  recipient_label TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE,
  FOREIGN KEY (clinic_id) REFERENCES clinic(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by_doctor_id) REFERENCES doctor(id)
);

CREATE TABLE IF NOT EXISTS api_usage (
  id TEXT PRIMARY KEY,
  month_key TEXT NOT NULL,
  service TEXT NOT NULL,
  used_units INTEGER NOT NULL DEFAULT 0,
  limit_units INTEGER NOT NULL,
  unit_label TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (month_key, service)
);

CREATE TABLE IF NOT EXISTS audio_cache (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  scope TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  reference_version INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  voice_name TEXT NOT NULL,
  template_version TEXT NOT NULL,
  provider_mode TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
  audio_base64 TEXT,
  r2_key TEXT,
  invalidated_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES session(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY,
  clinic_id TEXT,
  session_id TEXT,
  actor_role TEXT NOT NULL,
  actor_id TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
