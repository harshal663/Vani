import type { RxVersion } from "../types/vani.ts";

export const MOCK_RX_V1: RxVersion = {
  version: 1,
  lockedAt: "2026-11-29T01:10:00+05:30",
  amended: false,
  items: [
    {
      id: "rx-paracetamol",
      drug: "Paracetamol",
      strength: "650 mg",
      form: "tablet",
      slots: ["M", "N"],
      food: "after",
      days: 5,
    },
    {
      id: "rx-pan40",
      drug: "Pan",
      strength: "40 mg",
      form: "tablet",
      slots: ["M"],
      food: "empty",
      days: 5,
    },
  ],
};

export const MOCK_RX_V2: RxVersion = {
  version: 2,
  lockedAt: "2026-11-29T01:14:00+05:30",
  amended: true,
  items: [
    ...MOCK_RX_V1.items,
    {
      id: "rx-azithro",
      drug: "Azithromycin",
      strength: "500 mg",
      form: "tablet",
      slots: ["A"],
      food: "after",
      days: 3,
    },
  ],
};

export const MOCK_RX_MEERA: RxVersion = {
  version: 1,
  lockedAt: "2026-11-29T09:35:00+05:30",
  amended: false,
  items: [
    {
      id: "rx-meera-azithro",
      drug: "Azithromycin",
      strength: "500 mg",
      form: "tablet",
      slots: ["M"],
      food: "after",
      days: 5,
    },
    {
      id: "rx-meera-paracetamol",
      drug: "Paracetamol",
      strength: "650 mg",
      form: "tablet",
      slots: ["M", "N"],
      food: "after",
      days: 3,
    },
  ],
};

export interface DemoTranscriptPreset {
  id: string;
  label: string;
  text: string;
  target: "intake" | "teachback_pass" | "teachback_wrong";
}

export const DEMO_TRANSCRIPT_PRESETS: DemoTranscriptPreset[] = [
  {
    id: "noisy-intake-chief",
    label: "रुग्ण तक्रार: ताप व घसा दुखणे",
    text: "दोन दिवसांपासून ताप आहे आणि घसा दुखतोय",
    target: "intake",
  },
  {
    id: "intake-q1",
    label: "प्रश्न १ उत्तर: २ दिवस + ताप होय",
    text: "दोन दिवसांपासून ताप आहे",
    target: "intake",
  },
  {
    id: "intake-q2",
    label: "प्रश्न २ उत्तर: ॲलर्जी नाही",
    text: "कोणतीही ॲलर्जी नाही, सध्या दुसऱ्या गोळ्या चालू नाहीत",
    target: "intake",
  },
  {
    id: "tb-pass-mn-after",
    label: "बरोबर उत्तर (Paracetamol): सकाळी व रात्री जेवणानंतर",
    text: "सकाळी आणि रात्री जेवणानंतर",
    target: "teachback_pass",
  },
  {
    id: "tb-pass-m-empty",
    label: "बरोबर उत्तर (Pan 40): सकाळी रिकाम्या पोटी",
    text: "सकाळी रिकाम्या पोटी",
    target: "teachback_pass",
  },
  {
    id: "tb-wrong-test",
    label: "चुकीचे उत्तर (चाचणी): दुपारी रिकाम्या पोटी",
    text: "दुपारी रिकाम्या पोटी",
    target: "teachback_wrong",
  },
];
