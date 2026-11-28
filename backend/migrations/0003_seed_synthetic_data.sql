-- VANI D1 Migration 0003: Synthetic development & demonstration seed records
-- Contains ONLY synthetic demonstration clinic/doctor/consent records. No real PHI.

INSERT OR IGNORE INTO clinic (id, name, region, retention_days, created_at)
VALUES
  ('clinic_demo_pune', 'VANI Synthetic Demo Clinic (Pune)', 'IN-MH', 30, '2026-01-01T00:00:00.000Z'),
  ('clinic_demo_nagpur', 'VANI Synthetic Demo Clinic (Nagpur)', 'IN-MH', 30, '2026-01-01T00:00:00.000Z');

INSERT OR IGNORE INTO doctor (id, clinic_id, email, display_name, registration_label, is_active, created_at)
VALUES
  ('doc_demo_1', 'clinic_demo_pune', 'dr.kulkarni@vani.demo', 'Dr. Sneha Kulkarni (Synthetic)', 'SYNTH-MH-0001', 1, '2026-01-01T00:00:00.000Z'),
  ('doc_demo_2', 'clinic_demo_nagpur', 'dr.deshmukh@vani.demo', 'Dr. Rajesh Deshmukh (Synthetic)', 'SYNTH-MH-0002', 1, '2026-01-01T00:00:00.000Z');

INSERT OR IGNORE INTO consent_version (version, language_code, title, summary_marathi, summary_english, active, created_at)
VALUES (
  'v1.0-mr-en',
  'mr-IN',
  'VANI Communication Assistance Consent (Synthetic Demo)',
  'मी समजूतदारपणे संमती देतो/देते की माझा आवाज फक्त मजकूर तयार करण्यासाठी वापरला जाईल आणि कच्चा आवाज जतन केला जाणार नाही. ही प्रणाली निदान किंवा औषध शिफारस करत नाही.',
  'I consent to voice transcription solely to draft my communication note for my doctor. Raw audio is not stored. This system does not diagnose or recommend medicines.',
  1,
  '2026-01-01T00:00:00.000Z'
);
