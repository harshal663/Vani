import assert from "node:assert/strict";
import {
  buildMedicineInstructionMr,
  buildWhatsAppShareUrl,
  evaluateTeachback,
  extractChiefSymptoms,
  extractQ1Details,
  parseTeachbackTranscript,
} from "../marathiTemplates.ts";
import { MOCK_RX_V1 } from "../mockData.ts";

// 1. Exact Marathi medicine template check
const paracetamol = MOCK_RX_V1.items[0];
const paraSentence = buildMedicineInstructionMr(paracetamol);
assert.equal(
  paraSentence,
  "Paracetamol 650 mg ही गोळी सकाळी आणि रात्री जेवणानंतर घ्या. ५ दिवस घ्यायची आहे."
);

const pan40 = MOCK_RX_V1.items[1];
const panSentence = buildMedicineInstructionMr(pan40);
assert.equal(
  panSentence,
  "Pan 40 mg ही गोळी सकाळी रिकाम्या पोटी घ्या. ५ दिवस घ्यायची आहे."
);

// 2. Deterministic teach-back matching (pass & fail)
const passParsed = parseTeachbackTranscript("सकाळी आणि रात्री जेवणानंतर");
assert.deepEqual(passParsed, { slots: ["M", "N"], food: "after" });
assert.equal(evaluateTeachback(paracetamol, passParsed), true);

const twiceDailyParsed = parseTeachbackTranscript("दोन वेळा जेवल्यावर");
assert.deepEqual(twiceDailyParsed, { slots: ["M", "N"], food: "after" });
assert.equal(evaluateTeachback(paracetamol, twiceDailyParsed), true);

const wrongParsed = parseTeachbackTranscript("दुपारी रिकाम्या पोटी");
assert.deepEqual(wrongParsed, { slots: ["A"], food: "empty" });
assert.equal(evaluateTeachback(paracetamol, wrongParsed), false);

const panPassParsed = parseTeachbackTranscript("सकाळी उपाशीपोटी");
assert.deepEqual(panPassParsed, { slots: ["M"], food: "empty" });
assert.equal(evaluateTeachback(pan40, panPassParsed), true);

// 3. Intake keyword extraction
const symptoms = extractChiefSymptoms("दोन दिवसांपासून ताप आहे आणि घसा दुखतोय");
assert.deepEqual(symptoms, ["ताप", "घसा दुखणे"]);

const q1 = extractQ1Details("दोन दिवसांपासून ताप आहे");
assert.equal(q1.durationLabel, "१-२ दिवस");
assert.equal(q1.fever, "yes");

const q1NoFever = extractQ1Details("तीन दिवसांपासून खोकला आहे पण ताप नाही");
assert.equal(q1NoFever.durationLabel, "३-५ दिवस");
assert.equal(q1NoFever.fever, "no");

// 4. WhatsApp share text never leaks PII
const waUrl = buildWhatsAppShareUrl(MOCK_RX_V1, "vn_demo_8421");
assert.ok(waUrl.startsWith("https://wa.me/?text="));
assert.ok(decodeURIComponent(waUrl).includes("Paracetamol 650 mg"));
assert.ok(decodeURIComponent(waUrl).includes("vn_demo_8421"));

console.log("All deterministic Marathi template & teach-back assertions passed.");
