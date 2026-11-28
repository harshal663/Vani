-- VANI D1 Migration 0002: Performance indexes and retention support

CREATE INDEX IF NOT EXISTS idx_doctor_clinic ON doctor(clinic_id);
CREATE INDEX IF NOT EXISTS idx_doctor_auth_token_doctor ON doctor_auth_token(doctor_id);
CREATE INDEX IF NOT EXISTS idx_doctor_auth_token_expires ON doctor_auth_token(expires_at);

CREATE INDEX IF NOT EXISTS idx_session_clinic_doctor ON session(clinic_id, doctor_id);
CREATE INDEX IF NOT EXISTS idx_session_expires ON session(expires_at);
CREATE INDEX IF NOT EXISTS idx_session_retention ON session(retention_until);
CREATE INDEX IF NOT EXISTS idx_session_patient_state ON session(patient_state);

CREATE INDEX IF NOT EXISTS idx_patient_draft_rev_session ON patient_draft_revision(session_id, revision DESC);
CREATE INDEX IF NOT EXISTS idx_rx_draft_rev_session ON prescription_draft_revision(session_id, revision DESC);
CREATE INDEX IF NOT EXISTS idx_rx_version_session_latest ON rx_version(session_id, is_latest);
CREATE INDEX IF NOT EXISTS idx_rx_item_version ON rx_item(rx_version_id, item_order);

CREATE INDEX IF NOT EXISTS idx_teachback_session_active ON teachback_session(session_id, is_active);
CREATE INDEX IF NOT EXISTS idx_teachback_question_session ON teachback_question(teachback_session_id, question_order);
CREATE INDEX IF NOT EXISTS idx_teachback_attempt_question ON teachback_attempt(question_id, attempt_number);

CREATE INDEX IF NOT EXISTS idx_share_token_session ON share_token(session_id);
CREATE INDEX IF NOT EXISTS idx_share_token_expires ON share_token(expires_at);

CREATE INDEX IF NOT EXISTS idx_audio_cache_lookup
  ON audio_cache(session_id, scope, content_hash, voice_name, invalidated_at);

CREATE INDEX IF NOT EXISTS idx_audit_session_time ON audit(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_clinic_time ON audit(clinic_id, created_at DESC);
