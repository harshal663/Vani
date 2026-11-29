# Vani — Product Requirements Document (PRD)

**Version:** 0.3 · **Based on:** `Vani.md` · **Owner:** Harshal · **Context:** Scaler x Wispr India "runs on voice" competition  
**Stack constraints:** Cloudflare for hosting and database (Workers, Durable Objects, D1, R2, KV, Pages) with **Next.js 15** frontends (`apps/doctor` and `apps/patient`). **Meta Transcribe (`muse-voice-transcribe-1.0`)** for Speech-to-Text, **Google Cloud Text-to-Speech (Chirp 3 HD, `mr-IN`)** for Text-to-Speech, and **Google Translation** (if needed) for the English clinical brief. No LLM in the MVP.

---

## 1. Goals and non-goals

### Goals
1. **Close the loop:** after a prescription, verify by voice that the patient understood timing, food relation, and duration.
2. **Keep the doctor's eyes up:** the doctor prescribes entirely by speaking through Wispr Flow, with one deliberate tap to lock.
3. **Marathi first:** one language, done well, from intake to teach-back.
4. **Safe by construction:** deterministic parsing, reviewed sentence templates, human lock.
5. **Measurable:** every visit logs whether teach-back passed.

### Non-goals (MVP)
Diagnosis, drug recommendation, EMR replacement, billing, appointment booking, any language other than Marathi, direct Wispr API integration, LLM-generated patient text.

---

## 2. Success metrics

| Metric | Definition | MVP target (to be validated, not assumed) |
| --- | --- | --- |
| **Teach-back pass rate** | Share of medicines where the patient's spoken answer matches the prescription on the first try | Baseline from pilot; improve after one replay |
| **Understanding lift** | Correct-timing recall with Vani vs with a normal paper slip (small study) | A measured before/after number |
| **Doctor time cost** | Extra seconds per visit versus the doctor's usual flow | Under 30 seconds |
| **Parse accuracy** | Fraction of dictated medicines correctly structured without manual fix | At least 90% on the test set below |
| **Red-flag recall** | Seeded errors (missing dose, unknown drug) caught before the lock | 100% |
| **Consent completion** | Patients who finish the consent screen | Tracked |

---

## 3. Personas

| Persona | Description | Key need |
| --- | --- | --- |
| **Sunanda, 68 (patient)** | Marathi speaker, limited reading, uses a basic Android phone, often with a family member. | Say it, hear it, be sure. |
| **Rohan, 34 (family caregiver)** | Receives the shared link, wants to replay the plan. | Reliable replay, simple visuals. |
| **Dr. Patil, 45 (doctor)** | General practitioner, 40+ patients/day, uses a desktop in clinic, would use Wispr Flow. | No extra typing, nothing wrong gets sent. |
| **Pharmacist (secondary)** | Reads the structured plan to confirm dispensing. | A clean, unambiguous view. |

---

## 4. User stories and requirements

Priority: **P0** = must for demo, **P1** = should, **P2** = later.

### 4.1 Patient intake (Marathi)

| ID | Requirement | Pri |
| --- | --- | --- |
| PI-1 | Patient opens a zero-install Next.js PWA web page from a clinic QR code that carries a clinic ID and session token. | P0 |
| PI-2 | A Marathi consent screen is read aloud (via Google Chirp 3 HD cached audio) and shown in text; recording starts only after a clear tap on "agree". | P0 |
| PI-3 | One large mic button. Patient records up to 55–60 seconds (16-bit mono PCM WAV for Meta Transcribe); auto-stops on silence. | P0 |
| PI-4 | Two spoken follow-up questions chosen from a fixed list (duration of problem; fever yes/no; allergy to medicines yes/no; current medicines yes/no). Answers are transcribed via Meta Transcribe (`muse-voice-transcribe-1.0`) and mapped by keyword rules, with transcript visible. | P0 |
| PI-5 | System shows the patient a text confirmation of what it heard, and offers re-record / improve. | P1 |
| PI-6 | Generate the 4-line English Clinical Brief: (1) chief complaint (machine-translated quote), (2) duration, (3) fever / key yes-no answers, (4) allergies and current medicines as *patient-reported, unverified*. Always labelled as machine-translated. | P0 |
| PI-7 | Fallback if the microphone is blocked or STT quota is exhausted: Web Speech API or tap-to-choose common symptoms (icons). | P1 |

### 4.2 Doctor dictation and review (Wispr Flow)

| ID | Requirement | Pri |
| --- | --- | --- |
| DR-1 | Doctor Next.js screen auto-focuses a large dictation box. Text arriving from Wispr Flow (typed or pasted) is detected and parsed within 500 ms of the last input. | P0 |
| DR-2 | Parser extracts medicines into pill cards with: drug, strength, form, frequency, timing relative to food, duration, special instructions (SOS, with water, etc.). | P0 |
| DR-3 | Accept English and Hinglish: `1-0-1`, `BD`, `TDS`, `twice daily`, `subah shaam`, `after food`, `khane ke baad`, `5 days`, `x5d`, `SOS`. | P0 |
| DR-4 | Missing fields turn the card red and list what is missing. Lock is disabled while any card is red. | P0 |
| DR-5 | Unknown drug name: hard stop. Show up to three nearest dictionary matches as one-tap choices. | P0 |
| DR-6 | Spoken edit commands (as dictated sentences beginning with `"Vani"`): `change <drug> to <frequency/dose/duration>`, `add <field> to <drug>`, `remove <drug>`, `replace <drug> with <drug>`. Show a diff chip for each applied edit with undo. | P0 |
| DR-7 | Patient brief shown in a side panel while the doctor dictates. | P0 |
| DR-8 | Interaction safeguards: duplicate drug, daily dose above max, conflict with patient-reported allergy produce amber warnings that must be acknowledged. | P1 |
| DR-9 | **Safety Lock:** a deliberate tap (or `Ctrl+Enter`) after a review summary. Voice cannot lock. | P0 |
| DR-10 | After lock, the record is immutable. Amendments create version N+1 and re-send to the patient. | P0 |
| DR-11 | `DictationSource` interface so a future Wispr API client replaces the text box without touching the parser. | P1 |
| DR-12 | Doctor can view the patient's teach-back result for each medicine. | P0 |

### 4.3 Patient care plan (post-lock)

| ID | Requirement | Pri |
| --- | --- | --- |
| CP-1 | On lock, the patient's open page updates in under 3 seconds (live push), or on next open via the session link. | P0 |
| CP-2 | Each medicine is shown as a card: name, picture-style icon by form, **Sun/Moon strip** (morning, afternoon, night), food icon (before/after/with), and number of days. | P0 |
| CP-3 | Each card is spoken in Marathi using pre-approved templates and cached **Google Cloud TTS (Chirp 3 HD)** audio. | P0 |
| CP-4 | Plan can be replayed any time from the same link, works with cached audio when offline after first load. | P1 |
| CP-5 | "Share with family" button creates a share link (WhatsApp deep link). | P1 |
| CP-6 | Large-font, high-contrast, voice-first UI. No login. | P0 |

### 4.4 Teach-back (the core loop)

| ID | Requirement | Pri |
| --- | --- | --- |
| TB-1 | After the plan, Vani asks one question per medicine in Marathi (spoken via Google Chirp 3 HD), e.g. "When will you take this tablet?" and "Before or after food?" | P0 |
| TB-2 | The patient answers by voice (transcribed via Meta Transcribe, or by tapping the Sun/Moon strip). Speech is matched by keyword rules against expected slots (morning/afternoon/night, before/after food). | P0 |
| TB-3 | Correct: green tick and a short Marathi affirmation. Incorrect: replay that medicine's instruction, ask again once. | P0 |
| TB-4 | After a second miss, mark the medicine **"needs human explanation"**, show a clear message to ask the doctor or pharmacist, and flag it on the doctor/clinic screen. | P0 |
| TB-5 | Each medicine's teach-back result is stored (pass first try, pass after replay, flagged). | P0 |
| TB-6 | Total teach-back time per patient at most about 10 seconds per medicine. | P1 |

### 4.5 Clinic dashboard

| ID | Requirement | Pri |
| --- | --- | --- |
| CD-1 | Counts: visits, locked prescriptions, teach-back pass rate (first try / after replay / flagged). | P0 |
| CD-2 | Export CSV for the pilot analysis. | P1 |
| CD-3 | Configurable data retention. | P1 |

### 4.6 Consent, privacy, admin

| ID | Requirement | Pri |
| --- | --- | --- |
| PR-1 | Consent text and audio are versioned; consent record stored per session. | P0 |
| PR-2 | Raw audio is not retained after transcription. | P0 |
| PR-3 | Scheduled purge of expired sessions and records. | P1 |
| PR-4 | "Delete my data" via the session link. | P1 |

---

## 5. Parsing specification (no LLM)

**Pipeline:** normalize text → split into medicine segments → match drug against dictionary (fuzzy + phonetic) → extract slots with regex/grammar → validate against schema → emit pill cards and flags.

**Dictionary:** a bundled list of common Indian drugs (generics and top brands) derived from a public source such as the National List of Essential Medicines, extended by hand. Each entry stores: generic name, brand aliases, form, allowed strengths, max daily dose (where known), and a Marathi pronunciation hint.

### Slot grammar (examples)

| Input phrase | Parsed result |
| --- | --- |
| `"Paracetamol 650 1-0-1 after food 5 days"` | morning + night, after food, 5 days |
| `"Pan 40 empty stomach once daily"` | morning, empty stomach, duration missing → **red** |
| `"Cetirizine subah shaam"` | morning + night, food relation missing → **red** |
| `"Azithromycin 500 OD x3d"` | once daily, 3 days, food relation missing → **red** |
| `"Crocin SOS"` | as needed, dose missing → **red** |

Rule for `1-0-1`: read as morning-afternoon-night, always rendered back on the card as a Sun/Moon strip so the doctor sees the interpretation. Unusual patterns (such as `1-1-1-1`, or four-part schedules) require explicit confirmation.

**Parser test set (acceptance):** at least 60 dictated prescriptions covering English, Hinglish, Marathi-accented drug names, and 15 seeded errors. Run against the parser in CI.

---

## 6. Marathi template library (draft, requires native-speaker and pharmacist review)

| Slot | Marathi draft |
| --- | --- |
| Morning / Afternoon / Night | सकाळी / दुपारी / रात्री |
| After / Before food / Empty stomach | जेवणानंतर / जेवणापूर्वी / रिकाम्या पोटी |
| Once / twice / thrice a day | दिवसातून एकदा / दोन वेळा / तीन वेळा |
| If needed | गरज असल्यास |
| Duration | `{n}` दिवस |
| Sentence frame | `{drug}` ही `{form}` `{timing}` `{food}` घ्या. `{n}` दिवस घ्यायची आहे. |
| Teach-back frame | ही `{form}` तुम्ही कधी घ्याल? |

All patient-facing text is composed only from this library plus the drug name. Any change to a template requires re-review and regenerated audio.

---

## 7. UX flows

- **Patient:** QR → consent → mic → two follow-ups → "sent to doctor" → wait → plan appears (spoken via Google Chirp 3 HD) → teach-back → done / replay / flag.
- **Doctor:** open session → read brief → press Wispr hotkey → speak prescription → review cards (fix by speaking edits) → all green → Safety Lock → watch teach-back result.
- **Error states:** mic blocked; no network (queue and retry, show "saved on your phone"); speech not recognised (ask once more, then offer tap alternative); parse red flags (block lock with a clear message); expired session link.

---

## 8. Non-functional requirements

| Area | Requirement |
| --- | --- |
| **Latency** | Dictation → pill cards under 0.5 s. Patient audio to transcript under 4 s typical. Lock → patient screen update under 3 s. |
| **Accessibility** | Voice-first, 18px+ base font, icons with Marathi labels, works on low-end Android Chrome. |
| **Availability** | Next.js UI deployed to Cloudflare Pages; degrade gracefully when speech service quota is exhausted (Web Speech API / tap-based alternative). |
| **Security** | HTTPS only, per-session tokens, short expiry, no PII in URLs, secrets only in Worker environment variables. |
| **Cost** | Hosting and DB on Cloudflare free tiers; Meta Transcribe STT and Google Chirp 3 HD TTS / Translation metered under hard server-side quota caps (see `Architecture.md`). |
| **Auditability** | Prescription versions, lock events, consent version, template version recorded. |

---

## 9. Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Marathi speech accuracy poor on real accents or drug names | Teach-back unreliable | Day-1 accuracy spike on Meta Transcribe (`muse-voice-transcribe-1.0`); tap-based fallback; keyword rules tolerant to variants; treat missing confidence as `UNCERTAIN_RECOGNITION` |
| Wispr mishears Indian brand names | Parse red flags rise | Fuzzy and phonetic matching; one-tap nearest-match choices; dictionary growth |
| Free-tier limits on Cloudflare Workers CPU (10 ms/request) | Audio relay fails | Browser encodes PCM WAV; Worker streams multipart FormData directly without heavy audio transcoding |
| Meta Transcribe / Google Chirp 3 HD metered beyond credits | Cost ceiling | Pilot scale only; atomic D1 quota caps; Web Speech API fallback; caching & pre-rendering of all TTS |
| Mistranslated or misparsed instruction harms a patient | Safety | Templates only, lock, red flags, labelled translations, demo with synthetic data |
| Wispr unavailable on a judge's machine | Demo risk | Pre-recorded fallback and the text box accepts any dictation tool or typing |
| Regulatory (prescription, DPDP) | Cannot use in real clinics | Position as pilot/assistive; legal review before any real use |

---

## 10. Build plan

Assumes 3 weeks of part-time work. Adjust to the competition deadline; the **cut line** at the end of Phase 3 is the minimum demo.

| Phase | Days | Deliverables | Exit test |
| --- | --- | --- | --- |
| **0. Spikes** | 1–2 | Meta Transcribe (`muse-voice-transcribe-1.0`) Marathi accuracy test on 20 recorded sentences; Google Chirp 3 HD Marathi voice check; Wispr dictation test on 30 drug names; Worker streaming relay proof | Decide models, quota caps, and fallbacks with data |
| **1. Skeleton** | 3–4 | Repo, Next.js 15 apps + Worker + D1 schema, session create/join, doctor and patient shells | QR opens patient page; doctor sees session |
| **2. Parser + pill cards** | 5–8 | Dictionary, slot grammar, edit commands, red/amber flags, Safety Lock, versioning | 60-case test set passing |
| **3. Patient loop** | 9–13 | Consent, intake, brief, care plan with Sun/Moon strip, spoken templates, teach-back, replay and flag | End-to-end Granny-to-Granny demo works. **Cut line.** |
| **4. Evidence** | 14–17 | Interviews, before/after teach-back study, dashboard, CSV export | One real "understood correctly" number |
| **5. Polish** | 18–21 | Family share link, offline replay, privacy settings, demo script, backup recording | Rehearsed 90-second demo |

---

## 11. Acceptance tests (demo-critical)

1. A new patient completes consent, intake, and sees "sent to doctor" with no typing.
2. Doctor dictates three medicines in one breath; three cards appear; one is red (missing duration).
3. Spoken edit `"Vani, add five days to paracetamol"` clears the red flag and shows a diff chip.
4. Lock is disabled until all red flags clear; voice cannot lock.
5. Patient hears each medicine in Marathi (Google Chirp 3 HD) and sees the correct Sun/Moon pattern.
6. A wrong teach-back answer replays and re-asks; two wrong answers flag the medicine for human help.
7. After lock, edits create version 2 and notify the patient.
8. Killing the speech service (simulated) still lets the patient use tap-based intake and teach-back.
9. Dashboard shows accurate counts that match the database.

---

## 12. Open questions

1. What Marathi accuracy does **Meta Transcribe (`muse-voice-transcribe-1.0`)** achieve on real clinic accents, and what budget/credit cap should be set in `QUOTA_MUSE_MONTHLY_SECONDS`? (Day-1 spike.)
2. Who will review the Marathi template library (a native speaker and a pharmacist)?
3. Does the competition require a live Wispr integration, or is local use of Wispr Flow acceptable? (Ask the organisers; the design assumes the latter.)
4. Which clinic(s) can host a consenting pilot?
5. How should the 4-line brief handle patients who answer in a mix of Marathi and Hindi?
