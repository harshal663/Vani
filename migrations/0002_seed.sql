-- purpose: Idempotent synthetic clinic and doctor seed data for local dev and demo (NEEDS_CLINICAL_REVIEW).
-- NEEDS_CLINICAL_REVIEW: All seeded clinics, doctors, and demo passcodes are synthetic fixtures for dev/demo only.
-- Synthetic demo passcode: 'vani-demo-2026' -> SHA-256 hex = 97769044ad51c99bc03315226fbdcad21d6ca02874667294104c8499a99a3e5d

INSERT OR IGNORE INTO clinic (id, name, passcode_hash, retention_days, created_at)
VALUES
  (
    'clinic_demo_pune',
    'Vani Demo Clinic - Pune',
    '97769044ad51c99bc03315226fbdcad21d6ca02874667294104c8499a99a3e5d',
    30,
    1796000000
  ),
  (
    'clinic_demo_nagpur',
    'Vani Demo Clinic - Nagpur',
    '97769044ad51c99bc03315226fbdcad21d6ca02874667294104c8499a99a3e5d',
    30,
    1796000000
  );

INSERT OR IGNORE INTO doctor (id, clinic_id, display_name, created_at)
VALUES
  ('doc_demo_1', 'clinic_demo_pune', 'Dr. Sneha Kulkarni', 1796000000),
  ('doc_demo_2', 'clinic_demo_nagpur', 'Dr. Rajesh Deshmukh', 1796000000);

INSERT OR IGNORE INTO schema_version (version, name, applied_at)
VALUES (2, '0002_seed', CAST(strftime('%s', 'now') AS INTEGER));
