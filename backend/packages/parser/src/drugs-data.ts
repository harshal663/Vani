// purpose: Static TypeScript drug dictionary seed data imported without runtime JSON attribute incompatibilities.
import type { DrugEntry } from "@vani/schema";

export const DRUGS_SEED_DATA = [
  {
    "drugId": "SYN_MED_001",
    "genericName": "Paracetamol",
    "brandAliases": [
      "Crocin",
      "Dolo",
      "Calpol",
      "PCM",
      "Acetaminophen",
      "Metacin",
      "Pacimol"
    ],
    "devanagariAliases": [
      "पॅरासिटामॉल",
      "पैरासिटामोल",
      "क्रोसिन",
      "डोलो",
      "कॅलपॉल",
      "मेटासिन",
      "पॅसिमॉल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "suspension",
      "drops"
    ],
    "allowedStrengths": [
      "500mg",
      "650mg",
      "250mg/5ml",
      "125mg/5ml",
      "100mg/ml"
    ],
    "maxDailyMg": 4000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "पॅरासिटामॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_002",
    "genericName": "Amoxicillin",
    "brandAliases": [
      "Amox",
      "Mox",
      "Novamox",
      "Almox",
      "Cipmox"
    ],
    "devanagariAliases": [
      "अमोक्सिसिलिन",
      "अॅमोक्सिसिलिन",
      "एमोक्सिसिलिन",
      "अमॉक्स",
      "मॉक्स",
      "नोव्हामॉक्स",
      "सिपमॉक्स"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet",
      "syrup",
      "suspension"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "125mg/5ml",
      "250mg/5ml"
    ],
    "maxDailyMg": 3000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅमोक्सिसिलिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_003",
    "genericName": "Azithromycin",
    "brandAliases": [
      "Azithro",
      "Azee",
      "Azithral",
      "Zithromax",
      "Aziwok"
    ],
    "devanagariAliases": [
      "अॅझिथ्रोमायसिन",
      "अझिथ्रोमायसिन",
      "एझिथ्रोमाइसिन",
      "अझी",
      "अॅझिथ्रल",
      "अझिथ्रल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension",
      "syrup"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "200mg/5ml",
      "100mg/5ml"
    ],
    "maxDailyMg": 500,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅझिथ्रोमायसिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_004",
    "genericName": "Cetirizine",
    "brandAliases": [
      "Cetzine",
      "Okacet",
      "Alerid",
      "Zyrtec",
      "CTZ"
    ],
    "devanagariAliases": [
      "सेटिरिझिन",
      "सेटिरिझीन",
      "सेटझिन",
      "ओकासेट",
      "अॅलेरिड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg",
      "5mg/5ml"
    ],
    "maxDailyMg": 10,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सेटिरिझिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_005",
    "genericName": "Levocetirizine",
    "brandAliases": [
      "Levocet",
      "Xyzal",
      "1-AL",
      "LCZ",
      "Leczine"
    ],
    "devanagariAliases": [
      "लेव्होसेटिरिझिन",
      "लिवोसेटिरिझिन",
      "लेव्होसेट",
      "झायझॉल",
      "लेकझिन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup"
    ],
    "allowedStrengths": [
      "5mg",
      "2.5mg/5ml"
    ],
    "maxDailyMg": 5,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "लेव्होसेटिरिझिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_006",
    "genericName": "Pantoprazole",
    "brandAliases": [
      "Pan",
      "Pantocid",
      "Pantodac",
      "Panto"
    ],
    "devanagariAliases": [
      "पॅन्टोप्राझोल",
      "पॅंटोप्राझोल",
      "पैंटोप्राझोल",
      "पॅन",
      "पॅन्टोसिड",
      "पॅन्टोडॅक"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "capsule",
      "injection"
    ],
    "allowedStrengths": [
      "20mg",
      "40mg"
    ],
    "maxDailyMg": 80,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "पॅन्टोप्राझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_007",
    "genericName": "Omeprazole",
    "brandAliases": [
      "Omez",
      "Omep",
      "Ocid",
      "Lomac"
    ],
    "devanagariAliases": [
      "ओमेप्राझोल",
      "ओमेझ",
      "ओमेप",
      "ओसिड"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet"
    ],
    "allowedStrengths": [
      "20mg",
      "40mg"
    ],
    "maxDailyMg": 40,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ओमेप्राझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_008",
    "genericName": "Metformin",
    "brandAliases": [
      "Glycomet",
      "Glucophage",
      "Obimet",
      "Cetapin"
    ],
    "devanagariAliases": [
      "मेटफॉर्मिन",
      "ग्लायकोमेट",
      "ग्लुकोफेज",
      "ओबिमेट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "850mg",
      "1000mg"
    ],
    "maxDailyMg": 2550,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "मेटफॉर्मिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_009",
    "genericName": "Amlodipine",
    "brandAliases": [
      "Amlokind",
      "Amlopres",
      "Stamlo",
      "Amlovas",
      "Amlo"
    ],
    "devanagariAliases": [
      "अॅम्लोडिपिन",
      "अम्लोडिपिन",
      "एम्लोडिपिन",
      "अॅम्लोकाइंड",
      "अॅम्लोप्रेस",
      "स्टॅम्लो"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "2.5mg",
      "5mg",
      "10mg"
    ],
    "maxDailyMg": 10,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅम्लोडिपिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_010",
    "genericName": "Atorvastatin",
    "brandAliases": [
      "Atorva",
      "Lipitor",
      "Tonact",
      "Storvas",
      "Lipikind"
    ],
    "devanagariAliases": [
      "अॅटोर्वास्टॅटिन",
      "अटोर्वास्टॅटिन",
      "एटोर्वास्टेटिन",
      "अॅटोर्वा",
      "टोनॅक्ट",
      "स्टॉर्व्हास"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "10mg",
      "20mg",
      "40mg",
      "80mg"
    ],
    "maxDailyMg": 80,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅटोर्वास्टॅटिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_011",
    "genericName": "Ibuprofen",
    "brandAliases": [
      "Brufen",
      "Advil",
      "Ibugesic"
    ],
    "devanagariAliases": [
      "आयबुप्रोफेन",
      "इबुप्रोफेन",
      "ब्रुफेन",
      "आयब्युजेसिक"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "suspension"
    ],
    "allowedStrengths": [
      "200mg",
      "400mg",
      "600mg",
      "100mg/5ml"
    ],
    "maxDailyMg": 2400,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "आयबुप्रोफेन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_012",
    "genericName": "Montelukast",
    "brandAliases": [
      "Montair",
      "Romilast",
      "Montek",
      "Telekast"
    ],
    "devanagariAliases": [
      "मॉन्टेल्युकास्ट",
      "मोंटेलुकास्ट",
      "मॉन्टेअर",
      "रोमिलास्ट",
      "मॉन्टेक",
      "टेलिकास्ट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup"
    ],
    "allowedStrengths": [
      "4mg",
      "5mg",
      "10mg"
    ],
    "maxDailyMg": 10,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "मॉन्टेल्युकास्ट",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_013",
    "genericName": "Salbutamol",
    "brandAliases": [
      "Asthalin",
      "Albuterol",
      "Ventolin"
    ],
    "devanagariAliases": [
      "साल्ब्युटामॉल",
      "सॅल्ब्युटामॉल",
      "अस्थालिन",
      "व्हेंटोलिन"
    ],
    "form": "inhaler",
    "allowedForms": [
      "inhaler",
      "syrup",
      "tablet"
    ],
    "allowedStrengths": [
      "100mcg",
      "2mg/5ml",
      "2mg",
      "4mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "साल्ब्युटामॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_014",
    "genericName": "Oral Rehydration Salts",
    "brandAliases": [
      "ORS",
      "Electral",
      "Enerzal",
      "Prolyte ORS"
    ],
    "devanagariAliases": [
      "ओआरएस",
      "इलेक्ट्रल",
      "एनर्झल",
      "जीवनजल"
    ],
    "form": "sachet",
    "allowedForms": [
      "sachet"
    ],
    "allowedStrengths": [
      "21.8g",
      "4.2g"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "ओआरएस पावडर",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_015",
    "genericName": "Cholecalciferol",
    "brandAliases": [
      "Vitamin D3",
      "Uprise D3",
      "Calcirol",
      "D-Rise",
      "Tayo 60K"
    ],
    "devanagariAliases": [
      "कोलेकॅल्सिफेरॉल",
      "व्हिटॅमिन डी३",
      "व्हिटॅमिन डी3",
      "अपराइज डी३",
      "कॅल्सिरॉल"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "sachet",
      "drops",
      "tablet"
    ],
    "allowedStrengths": [
      "60000iu",
      "1000iu",
      "2000iu",
      "800iu/ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "व्हिटॅमिन डी३",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_016",
    "genericName": "Ferrous Ascorbate",
    "brandAliases": [
      "Orofer",
      "Orofer XT",
      "Autrin",
      "Dexorange",
      "Feronia XT"
    ],
    "devanagariAliases": [
      "फेरस अस्कॉर्बेट",
      "ऑरोफर",
      "ऑरोफर एक्सटी",
      "डेक्सोरेंज",
      "ऑट्रिन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "capsule"
    ],
    "allowedStrengths": [
      "100mg",
      "30mg/5ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "आयर्न गोळी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_017",
    "genericName": "Calcium Carbonate",
    "brandAliases": [
      "Shelcal",
      "Gemcal",
      "Calcimax",
      "Cipcal"
    ],
    "devanagariAliases": [
      "कॅल्शियम कार्बोनेट",
      "शेलकॅल",
      "जेमकॅल",
      "कॅल्सिमॅक्स",
      "सिपकॅल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup"
    ],
    "allowedStrengths": [
      "500mg",
      "250mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "कॅल्शियम गोळी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_018",
    "genericName": "Ondansetron",
    "brandAliases": [
      "Emeset",
      "Ondem",
      "Vomikind",
      "Zofer"
    ],
    "devanagariAliases": [
      "ओन्डेनसेट्रॉन",
      "ऑन्डेनसेट्रॉन",
      "इमेसेट",
      "ओन्डेम",
      "व्होमीकाइंड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "injection"
    ],
    "allowedStrengths": [
      "4mg",
      "8mg",
      "2mg/5ml"
    ],
    "maxDailyMg": 24,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ओन्डेनसेट्रॉन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_019",
    "genericName": "Diclofenac",
    "brandAliases": [
      "Voveran",
      "Volini",
      "Reactin",
      "Dynapar"
    ],
    "devanagariAliases": [
      "डायक्लोफेनाक",
      "डिक्लोफेनाक",
      "व्होव्हेरॉन",
      "व्होलिनी",
      "डायनापार"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "gel",
      "ointment",
      "injection"
    ],
    "allowedStrengths": [
      "50mg",
      "75mg",
      "100mg",
      "1%"
    ],
    "maxDailyMg": 150,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "डायक्लोफेनाक",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_020",
    "genericName": "Telmisartan",
    "brandAliases": [
      "Telma",
      "Telmikind",
      "Telsar",
      "Telista"
    ],
    "devanagariAliases": [
      "टेल्मिसार्टन",
      "टेल्मा",
      "टेल्मीकाइंड",
      "टेल्सार"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "20mg",
      "40mg",
      "80mg"
    ],
    "maxDailyMg": 80,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "टेल्मिसार्टन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_021",
    "genericName": "Amoxicillin Clavulanate",
    "brandAliases": [
      "Augmentin",
      "Moxikind CV",
      "Clavam",
      "Amoxyclav",
      "Advent"
    ],
    "devanagariAliases": [
      "अॅमोक्सिसिलिन क्लॅव्हुलानेट",
      "ऑगमेंटिन",
      "मॉक्सीकाइंड सीव्ही",
      "क्लॅव्हॅम",
      "अॅमोक्सीक्लॅव्ह"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "suspension"
    ],
    "allowedStrengths": [
      "625mg",
      "375mg",
      "1000mg",
      "228.5mg/5ml",
      "457mg/5ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "अ‍ॅमोक्सिसिलिन क्लॅव्हुलानेट",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_022",
    "genericName": "Dextromethorphan",
    "brandAliases": [
      "Benadryl DR",
      "Tusq DX",
      "Alex",
      "Grilinctus"
    ],
    "devanagariAliases": [
      "डेक्स्ट्रोमेथॉर्फन",
      "बेनाड्रिल डीआर",
      "टस्क डीएक्स",
      "अॅलेक्स",
      "ग्रिलिंक्टस"
    ],
    "form": "syrup",
    "allowedForms": [
      "syrup"
    ],
    "allowedStrengths": [
      "10mg/5ml",
      "15mg/5ml"
    ],
    "maxDailyMg": 120,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "खोकल्याचे सिरप डेक्सट्रोमेथॉर्फन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_023",
    "genericName": "Mupirocin",
    "brandAliases": [
      "T-Bact",
      "TBact",
      "Bactroban",
      "Supirocin"
    ],
    "devanagariAliases": [
      "म्युपिरोसिन",
      "टी-बॅक्ट",
      "टीबॅक्ट",
      "बॅक्ट्रोबॅन",
      "सुपिरोसिन"
    ],
    "form": "ointment",
    "allowedForms": [
      "ointment",
      "cream"
    ],
    "allowedStrengths": [
      "2%"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "म्युपिरोसिन मलम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_024",
    "genericName": "Carboxymethylcellulose",
    "brandAliases": [
      "Refresh Tears",
      "CMC Eye Drops",
      "Lubrijoint",
      "Tear Drops"
    ],
    "devanagariAliases": [
      "कार्बोक्सीमिथाइलसेल्युलोज",
      "रिफ्रेश टिअर्स",
      "सीएमसी आय ड्रॉप्स"
    ],
    "form": "drops",
    "allowedForms": [
      "drops"
    ],
    "allowedStrengths": [
      "0.5%",
      "1%"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "डोळ्याचे थेंब",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_025",
    "genericName": "Domperidone",
    "brandAliases": [
      "Domstal",
      "Domdt",
      "Vomistop"
    ],
    "devanagariAliases": [
      "डॉमपेरिडोन",
      "डोमस्टॉल",
      "व्होमिस्टॉप"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension",
      "drops"
    ],
    "allowedStrengths": [
      "10mg",
      "1mg/ml"
    ],
    "maxDailyMg": 30,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "डॉमपेरिडोन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_026",
    "genericName": "Pantoprazole Domperidone",
    "brandAliases": [
      "Pan D",
      "Pantocid DSR",
      "Pantodac DSR",
      "Pan DSR"
    ],
    "devanagariAliases": [
      "पॅन्टोप्राझोल डॉमपेरिडोन",
      "पॅन डी",
      "पॅन्टोसिड डीएसआर",
      "पॅन डीएसआर"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet"
    ],
    "allowedStrengths": [
      "40mg/30mg",
      "40mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "पॅन डी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_027",
    "genericName": "Rabeprazole",
    "brandAliases": [
      "Razo",
      "Rablet",
      "Happi",
      "Veloz"
    ],
    "devanagariAliases": [
      "रॅबेप्राझोल",
      "रॅझो",
      "रॅब्लेट",
      "वेलॉझ"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "capsule"
    ],
    "allowedStrengths": [
      "20mg",
      "10mg"
    ],
    "maxDailyMg": 40,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "रॅबेप्राझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_028",
    "genericName": "Rabeprazole Domperidone",
    "brandAliases": [
      "Razo D",
      "Rablet D",
      "Happi D",
      "Veloz D"
    ],
    "devanagariAliases": [
      "रॅबेप्राझोल डॉमपेरिडोन",
      "रॅझो डी",
      "रॅब्लेट डी",
      "हॅपी डी"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule"
    ],
    "allowedStrengths": [
      "20mg/30mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "रॅझो डी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_029",
    "genericName": "Esomeprazole",
    "brandAliases": [
      "Nexpro",
      "Sompraz",
      "Esoz",
      "Raciper"
    ],
    "devanagariAliases": [
      "इसोमेप्राझोल",
      "नेक्सप्रो",
      "सोम्प्राझ",
      "रॅसिपर"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "capsule"
    ],
    "allowedStrengths": [
      "20mg",
      "40mg"
    ],
    "maxDailyMg": 40,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "इसोमेप्राझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_030",
    "genericName": "Ranitidine",
    "brandAliases": [
      "Rantac",
      "Aciloc",
      "Zinetac"
    ],
    "devanagariAliases": [
      "रॅनिटिडिन",
      "रॅन्टॅक",
      "अॅसिलॉक",
      "झिनेटॅक"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "injection"
    ],
    "allowedStrengths": [
      "150mg",
      "300mg"
    ],
    "maxDailyMg": 300,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "रॅनिटिडिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_031",
    "genericName": "Famotidine",
    "brandAliases": [
      "Famocid",
      "Famtac",
      "Topcid"
    ],
    "devanagariAliases": [
      "फॅमोटिडिन",
      "फॅमोसिड",
      "फॅम्टॅक",
      "टॉपसिड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "20mg",
      "40mg"
    ],
    "maxDailyMg": 40,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "फॅमोटिडिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_032",
    "genericName": "Sucralfate",
    "brandAliases": [
      "Sucrafil",
      "Sparacid",
      "Sucral"
    ],
    "devanagariAliases": [
      "सुक्राल्फेट",
      "सुक्राफिल",
      "स्पॅरासिड"
    ],
    "form": "suspension",
    "allowedForms": [
      "suspension",
      "syrup",
      "tablet"
    ],
    "allowedStrengths": [
      "1g/5ml",
      "1g",
      "1000mg"
    ],
    "maxDailyMg": 4000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सुक्राल्फेट",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_033",
    "genericName": "Magaldrate Simethicone",
    "brandAliases": [
      "Digene",
      "Gelusil",
      "Mucaine",
      "Tricaine"
    ],
    "devanagariAliases": [
      "मॅगॅल्ड्रेट सिमेथिकोन",
      "डायजिन",
      "जेलुसिल",
      "म्युकेन"
    ],
    "form": "syrup",
    "allowedForms": [
      "syrup",
      "suspension",
      "tablet"
    ],
    "allowedStrengths": [
      "400mg/5ml",
      "540mg/5ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "अँटासिड सिरप",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_034",
    "genericName": "Ibuprofen Paracetamol",
    "brandAliases": [
      "Combiflam",
      "Ibugesic Plus",
      "Flexon",
      "Brufen Plus"
    ],
    "devanagariAliases": [
      "आयबुप्रोफेन पॅरासिटामॉल",
      "कॉम्बिफ्लॅम",
      "फ्लेक्सॉन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension",
      "syrup"
    ],
    "allowedStrengths": [
      "400mg/325mg",
      "100mg/162.5mg/5ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "कॉम्बिफ्लॅम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_035",
    "genericName": "Aceclofenac",
    "brandAliases": [
      "Zerodol",
      "Hifenac",
      "Aceclo"
    ],
    "devanagariAliases": [
      "अॅसेक्लोफेनाक",
      "असेक्लोफेनाक",
      "झेरोडॉल",
      "हायफेनॅक"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "100mg",
      "200mg"
    ],
    "maxDailyMg": 200,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅसेक्लोफेनाक",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_036",
    "genericName": "Aceclofenac Paracetamol",
    "brandAliases": [
      "Zerodol P",
      "Hifenac P",
      "Aldigesic P"
    ],
    "devanagariAliases": [
      "अॅसेक्लोफेनाक पॅरासिटामॉल",
      "झेरोडॉल पी",
      "हायफेनॅक पी"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "100mg/325mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "झेरोडॉल पी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_037",
    "genericName": "Aceclofenac Serratiopeptidase Paracetamol",
    "brandAliases": [
      "Zerodol SP",
      "Hifenac D",
      "Signoflam"
    ],
    "devanagariAliases": [
      "झेरोडॉल एसपी",
      "हायफेनॅक डी",
      "सिग्नोफ्लॅम"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "100mg/15mg/325mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "झेरोडॉल एसपी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_038",
    "genericName": "Etoricoxib",
    "brandAliases": [
      "Nucoxia",
      "Etoshine",
      "Etody"
    ],
    "devanagariAliases": [
      "इटोरिकॉक्सिब",
      "न्युकोक्सिया",
      "इटोशाइन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "60mg",
      "90mg",
      "120mg"
    ],
    "maxDailyMg": 120,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "इटोरिकॉक्सिब",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_039",
    "genericName": "Naproxen",
    "brandAliases": [
      "Naprosyn",
      "Naxdom"
    ],
    "devanagariAliases": [
      "नॅप्रोक्सेन",
      "नॅप्रोसिन",
      "नॅक्सडॉम"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg"
    ],
    "maxDailyMg": 1250,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "नॅप्रोक्सेन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_040",
    "genericName": "Mefenamic Acid",
    "brandAliases": [
      "Meftal",
      "Ponstan",
      "Meftal P"
    ],
    "devanagariAliases": [
      "मेफेनॅमिक अॅसिड",
      "मेफ्टाल",
      "मेफ्टाल पी"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "100mg/5ml"
    ],
    "maxDailyMg": 1500,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "मेफेनॅमिक अ‍ॅसिड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_041",
    "genericName": "Mefenamic Acid Dicyclomine",
    "brandAliases": [
      "Meftal Spas",
      "Spasmoproxyvon"
    ],
    "devanagariAliases": [
      "मेफ्टाल स्पास",
      "स्पाझ्मोप्रॉक्सीव्हॉन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "250mg/10mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "मेफ्टाल स्पास",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_042",
    "genericName": "Dicyclomine Paracetamol",
    "brandAliases": [
      "Cyclopam",
      "Colimex",
      "Spasmonil"
    ],
    "devanagariAliases": [
      "डायसायक्लोमाइन पॅरासिटामॉल",
      "सायक्लोपॅम",
      "कॉलिमेक्स"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "drops",
      "syrup"
    ],
    "allowedStrengths": [
      "20mg/500mg",
      "10mg/40mg/ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "सायक्लोपॅम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_043",
    "genericName": "Drotaverine",
    "brandAliases": [
      "Drotin",
      "Drotin DS",
      "No-Spa"
    ],
    "devanagariAliases": [
      "ड्रोटाव्हेरिन",
      "ड्रोटिन",
      "ड्रोटिन डीएस",
      "नो-स्पा"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "injection"
    ],
    "allowedStrengths": [
      "40mg",
      "80mg"
    ],
    "maxDailyMg": 240,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ड्रोटाव्हेरिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_044",
    "genericName": "Hyoscine Butylbromide",
    "brandAliases": [
      "Buscopan",
      "Hyocimax"
    ],
    "devanagariAliases": [
      "हायोसिन ब्युटिलब्रोमाइड",
      "बस्कोपॅन",
      "हायोसिमॅक्स"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "injection"
    ],
    "allowedStrengths": [
      "10mg",
      "20mg/ml"
    ],
    "maxDailyMg": 80,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "बस्कोपॅन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_045",
    "genericName": "Tramadol",
    "brandAliases": [
      "Tramazac",
      "Contramal",
      "Domadol"
    ],
    "devanagariAliases": [
      "ट्रॅमाडॉल",
      "ट्रॅमाझॅक",
      "कॉन्ट्रामल"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet",
      "injection"
    ],
    "allowedStrengths": [
      "50mg",
      "100mg"
    ],
    "maxDailyMg": 400,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ट्रॅमाडॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_046",
    "genericName": "Tramadol Paracetamol",
    "brandAliases": [
      "Ultracet",
      "Calpol T"
    ],
    "devanagariAliases": [
      "ट्रॅमाडॉल पॅरासिटामॉल",
      "अल्ट्रासेट",
      "कॅलपॉल टी"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "37.5mg/325mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "अल्ट्रासेट",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_047",
    "genericName": "Aspirin",
    "brandAliases": [
      "Ecosprin",
      "Disprin",
      "Loprin"
    ],
    "devanagariAliases": [
      "अॅस्पिरिन",
      "एस्पिरिन",
      "इकोस्प्रिन",
      "डिस्प्रिन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "75mg",
      "150mg",
      "325mg"
    ],
    "maxDailyMg": 4000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅस्पिरिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_048",
    "genericName": "Clopidogrel",
    "brandAliases": [
      "Clopilet",
      "Plavix",
      "Clopitab",
      "Deplatt"
    ],
    "devanagariAliases": [
      "क्लोपिडोग्रेल",
      "क्लोपिलेट",
      "प्लाव्हिक्स",
      "डिप्लॅट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "75mg",
      "150mg"
    ],
    "maxDailyMg": 150,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "क्लोपिडोग्रेल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_049",
    "genericName": "Rosuvastatin",
    "brandAliases": [
      "Rosuvas",
      "Crestor",
      "Rozavel",
      "Novastat"
    ],
    "devanagariAliases": [
      "रोसुव्हास्टॅटिन",
      "रोसुव्हास",
      "क्रेस्टॉर",
      "रोझावेल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg",
      "20mg",
      "40mg"
    ],
    "maxDailyMg": 40,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "रोसुव्हास्टॅटिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_050",
    "genericName": "Fenofibrate",
    "brandAliases": [
      "Lipicard",
      "Stanlip",
      "Fenolip"
    ],
    "devanagariAliases": [
      "फेनोफायब्रेट",
      "लिपिकार्ड",
      "स्टॅनलिप"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "capsule"
    ],
    "allowedStrengths": [
      "145mg",
      "160mg",
      "200mg"
    ],
    "maxDailyMg": 200,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "फेनोफायब्रेट",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_051",
    "genericName": "Losartan",
    "brandAliases": [
      "Losar",
      "Repace",
      "Losacar",
      "Tozaar"
    ],
    "devanagariAliases": [
      "लोसार्टन",
      "लोसार",
      "लोसाकार"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "25mg",
      "50mg",
      "100mg"
    ],
    "maxDailyMg": 100,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "लोसार्टन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_052",
    "genericName": "Olmesartan",
    "brandAliases": [
      "Olmezest",
      "Olmy",
      "Olsar",
      "Benicar"
    ],
    "devanagariAliases": [
      "ऑल्मेसार्टन",
      "ऑल्मेझेस्ट",
      "ऑल्मी",
      "ऑल्सार"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "10mg",
      "20mg",
      "40mg"
    ],
    "maxDailyMg": 40,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ऑल्मेसार्टन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_053",
    "genericName": "Telmisartan Hydrochlorothiazide",
    "brandAliases": [
      "Telma H",
      "Telsar H",
      "Telmikind H"
    ],
    "devanagariAliases": [
      "टेल्मा एच",
      "टेल्सार एच",
      "टेल्मीकाइंड एच"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "40mg/12.5mg",
      "80mg/12.5mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "टेल्मा एच",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_054",
    "genericName": "Metoprolol",
    "brandAliases": [
      "Metolar",
      "Seloken",
      "Betaloc",
      "Metocard"
    ],
    "devanagariAliases": [
      "मेटोप्रोलॉल",
      "मेटोलार",
      "सेलोकेन",
      "बिटालॉक"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "25mg",
      "50mg",
      "100mg"
    ],
    "maxDailyMg": 400,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "मेटोप्रोलॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_055",
    "genericName": "Atenolol",
    "brandAliases": [
      "Aten",
      "Tenormin",
      "Betacard"
    ],
    "devanagariAliases": [
      "अॅटेनोलॉल",
      "अटेनोलॉल",
      "अॅटेन",
      "टेनॉर्मिन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "25mg",
      "50mg",
      "100mg"
    ],
    "maxDailyMg": 100,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅटेनोलॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_056",
    "genericName": "Bisoprolol",
    "brandAliases": [
      "Concor",
      "Bisoheart",
      "Corbis"
    ],
    "devanagariAliases": [
      "बिसोप्रोलॉल",
      "कॉन्कोर",
      "बिसोहार्ट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "2.5mg",
      "5mg",
      "10mg"
    ],
    "maxDailyMg": 20,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "बिसोप्रोलॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_057",
    "genericName": "Cilnidipine",
    "brandAliases": [
      "Cilacar",
      "Cilaheart",
      "Cinod"
    ],
    "devanagariAliases": [
      "सिल्निडिपिन",
      "सिलाकार",
      "सिनॉड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg",
      "20mg"
    ],
    "maxDailyMg": 20,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सिल्निडिपिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_058",
    "genericName": "Ramipril",
    "brandAliases": [
      "Cardace",
      "Ramistar",
      "Hopace"
    ],
    "devanagariAliases": [
      "रॅमिप्रिल",
      "कार्डेस",
      "रॅमिस्टार"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "capsule"
    ],
    "allowedStrengths": [
      "1.25mg",
      "2.5mg",
      "5mg",
      "10mg"
    ],
    "maxDailyMg": 10,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "रॅमिप्रिल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_059",
    "genericName": "Enalapril",
    "brandAliases": [
      "Envas",
      "Enam",
      "Nuril"
    ],
    "devanagariAliases": [
      "एनॅलाप्रिल",
      "एन्वास",
      "एनॅम"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "2.5mg",
      "5mg",
      "10mg"
    ],
    "maxDailyMg": 40,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "एनॅलाप्रिल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_060",
    "genericName": "Furosemide",
    "brandAliases": [
      "Lasix",
      "Frusenex"
    ],
    "devanagariAliases": [
      "फ्युरोसेमाइड",
      "लॅसिक्स",
      "फ्रुसेनेक्स"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "injection"
    ],
    "allowedStrengths": [
      "20mg",
      "40mg",
      "10mg/ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "फ्युरोसेमाइड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_061",
    "genericName": "Spironolactone",
    "brandAliases": [
      "Aldactone",
      "Lasilactone"
    ],
    "devanagariAliases": [
      "स्पायरोनोलॅक्टोन",
      "अल्डॅक्टोन",
      "लॅसिलॅक्टोन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "25mg",
      "50mg",
      "100mg"
    ],
    "maxDailyMg": 400,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "स्पायरोनोलॅक्टोन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_062",
    "genericName": "Torsemide",
    "brandAliases": [
      "Dytor",
      "Torsinex"
    ],
    "devanagariAliases": [
      "टॉर्सेमाइड",
      "डायटॉर",
      "टॉर्सिनेक्स"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "injection"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg",
      "20mg",
      "40mg"
    ],
    "maxDailyMg": 200,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "टॉर्सेमाइड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_063",
    "genericName": "Isosorbide Dinitrate",
    "brandAliases": [
      "Sorbitrate",
      "Isordil"
    ],
    "devanagariAliases": [
      "आयसोसॉर्बाइड डायनायट्रेट",
      "सॉर्बिट्रेट",
      "आयसॉर्डिल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "सॉर्बिट्रेट",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_064",
    "genericName": "Nitroglycerin",
    "brandAliases": [
      "Nitrocontin",
      "Angispan",
      "GTN"
    ],
    "devanagariAliases": [
      "नायट्रोग्लिसरीन",
      "नायट्रोकॉन्टिन",
      "अँजिस्पॅन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "spray",
      "injection"
    ],
    "allowedStrengths": [
      "2.6mg",
      "6.4mg",
      "0.5mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "नायट्रोग्लिसरीन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_065",
    "genericName": "Glimepiride",
    "brandAliases": [
      "Amaryl",
      "Glimer",
      "Glimestar",
      "GP"
    ],
    "devanagariAliases": [
      "ग्लिमेपिराइड",
      "अॅमॅरिल",
      "ग्लिमर",
      "ग्लिमस्टार"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "1mg",
      "2mg",
      "3mg",
      "4mg"
    ],
    "maxDailyMg": 8,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ग्लिमेपिराइड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_066",
    "genericName": "Glimepiride Metformin",
    "brandAliases": [
      "Glycomet GP",
      "Amaryl M",
      "Glimestar M"
    ],
    "devanagariAliases": [
      "ग्लायकोमेट जीपी",
      "अॅमॅरिल एम",
      "ग्लिमस्टार एम"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "1mg/500mg",
      "2mg/500mg",
      "2mg/1000mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "ग्लायकोमेट जीपी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_067",
    "genericName": "Gliclazide",
    "brandAliases": [
      "Diamicron",
      "Glizid",
      "Reclide"
    ],
    "devanagariAliases": [
      "ग्लिक्लाझाइड",
      "डायमिक्रॉन",
      "ग्लिझिड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "30mg",
      "40mg",
      "60mg",
      "80mg"
    ],
    "maxDailyMg": 320,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ग्लिक्लाझाइड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_068",
    "genericName": "Sitagliptin",
    "brandAliases": [
      "Januvia",
      "Istavel",
      "Zita"
    ],
    "devanagariAliases": [
      "सिटाग्लिप्टिन",
      "जानुव्हिया",
      "इस्टाव्हेल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "25mg",
      "50mg",
      "100mg"
    ],
    "maxDailyMg": 100,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सिटाग्लिप्टिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_069",
    "genericName": "Vildagliptin",
    "brandAliases": [
      "Galvus",
      "Jalra",
      "Zomelis"
    ],
    "devanagariAliases": [
      "विल्डाग्लिप्टिन",
      "गॅल्व्हस",
      "जाल्रा",
      "झोमेलिस"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "50mg"
    ],
    "maxDailyMg": 100,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "विल्डाग्लिप्टिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_070",
    "genericName": "Teneligliptin",
    "brandAliases": [
      "Tenepure",
      "Tenepla",
      "Ziten"
    ],
    "devanagariAliases": [
      "टेनेलिग्लिप्टिन",
      "टेनेप्युअर",
      "झिटेन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "20mg"
    ],
    "maxDailyMg": 40,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "टेनेलिग्लिप्टिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_071",
    "genericName": "Empagliflozin",
    "brandAliases": [
      "Jardiance",
      "Gibtulio"
    ],
    "devanagariAliases": [
      "एम्पाग्लिफ्लोझिन",
      "जार्डियन्स"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "10mg",
      "25mg"
    ],
    "maxDailyMg": 25,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "एम्पाग्लिफ्लोझिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_072",
    "genericName": "Dapagliflozin",
    "brandAliases": [
      "Forxiga",
      "Oxra",
      "Udapa"
    ],
    "devanagariAliases": [
      "डॅपाग्लिफ्लोझिन",
      "फॉर्क्सिगा",
      "ऑक्स्रा"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg"
    ],
    "maxDailyMg": 10,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "डॅपाग्लिफ्लोझिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_073",
    "genericName": "Insulin Glargine",
    "brandAliases": [
      "Lantus",
      "Basalog",
      "Toujeo"
    ],
    "devanagariAliases": [
      "इन्सुलिन ग्लार्जिन",
      "लँटस",
      "बॅसालॉग"
    ],
    "form": "injection",
    "allowedForms": [
      "injection"
    ],
    "allowedStrengths": [
      "100iu/ml",
      "300iu/ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "इन्सुलिन ग्लार्जिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_074",
    "genericName": "Insulin Biphasic Isophane",
    "brandAliases": [
      "Human Mixtard",
      "Mixtard 30",
      "Huminsulin 30/70"
    ],
    "devanagariAliases": [
      "मिक्सटार्ड इन्सुलिन",
      "ह्युमन मिक्सटार्ड",
      "मिक्सटार्ड"
    ],
    "form": "injection",
    "allowedForms": [
      "injection"
    ],
    "allowedStrengths": [
      "40iu/ml",
      "100iu/ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "मिक्सटार्ड इन्सुलिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_075",
    "genericName": "Levothyroxine",
    "brandAliases": [
      "Thyronorm",
      "Eltroxin",
      "Thyrox"
    ],
    "devanagariAliases": [
      "लेव्होथायरॉक्सिन",
      "थायरोनॉर्म",
      "एल्ट्रॉक्सिन",
      "थायरॉक्स"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "12.5mcg",
      "25mcg",
      "50mcg",
      "75mcg",
      "100mcg",
      "125mcg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "थायरोनॉर्म",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_076",
    "genericName": "Carbimazole",
    "brandAliases": [
      "Neomercazole",
      "Thyrocab"
    ],
    "devanagariAliases": [
      "कार्बिमाझोल",
      "निओमर्काझोल",
      "थायरोकॅब"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg",
      "20mg"
    ],
    "maxDailyMg": 60,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "कार्बिमाझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_077",
    "genericName": "Ciprofloxacin",
    "brandAliases": [
      "Ciplox",
      "Cifran",
      "Cipro"
    ],
    "devanagariAliases": [
      "सिप्रोफ्लॉक्सासिन",
      "सिप्लॉक्स",
      "सिफ्रान",
      "सिप्रो"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "drops",
      "ointment"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "750mg",
      "0.3%"
    ],
    "maxDailyMg": 1500,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सिप्रोफ्लॉक्सासिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_078",
    "genericName": "Ofloxacin",
    "brandAliases": [
      "Oflox",
      "Zanocin",
      "Zenflox"
    ],
    "devanagariAliases": [
      "ओफ्लॉक्सासिन",
      "ओफ्लॉक्स",
      "झॅनोसिन",
      "झेनफ्लॉक्स"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "drops"
    ],
    "allowedStrengths": [
      "200mg",
      "400mg",
      "50mg/5ml",
      "0.3%"
    ],
    "maxDailyMg": 800,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ओफ्लॉक्सासिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_079",
    "genericName": "Ofloxacin Ornidazole",
    "brandAliases": [
      "O2",
      "Ornof",
      "Zenflox OZ",
      "Oflox OZ"
    ],
    "devanagariAliases": [
      "ओफ्लॉक्सासिन ऑर्निडाझोल",
      "ओ२",
      "ऑर्नॉफ",
      "झेनफ्लॉक्स ओझेड",
      "ओफ्लॉक्स ओझेड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension"
    ],
    "allowedStrengths": [
      "200mg/500mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "ओ टू गोळी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_080",
    "genericName": "Norfloxacin",
    "brandAliases": [
      "Norflox",
      "Norflox TZ",
      "Normax"
    ],
    "devanagariAliases": [
      "नॉरफ्लॉक्सासिन",
      "नॉरफ्लॉक्स",
      "नॉरफ्लॉक्स टीझेड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "drops"
    ],
    "allowedStrengths": [
      "400mg",
      "0.3%"
    ],
    "maxDailyMg": 800,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "नॉरफ्लॉक्सासिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_081",
    "genericName": "Levofloxacin",
    "brandAliases": [
      "Levomac",
      "Glevo",
      "Loxof",
      "Tavanic"
    ],
    "devanagariAliases": [
      "लेव्होफ्लॉक्सासिन",
      "लेव्होमॅक",
      "ग्लेव्हो"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "drops"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "750mg",
      "0.5%"
    ],
    "maxDailyMg": 750,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "लेव्होफ्लॉक्सासिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_082",
    "genericName": "Moxifloxacin",
    "brandAliases": [
      "Moxif",
      "Vigamox",
      "Milflox"
    ],
    "devanagariAliases": [
      "मॉक्सीफ्लॉक्सासिन",
      "मॉक्सिफ",
      "व्हिगामॉक्स"
    ],
    "form": "drops",
    "allowedForms": [
      "drops",
      "tablet",
      "ointment"
    ],
    "allowedStrengths": [
      "0.5%",
      "400mg"
    ],
    "maxDailyMg": 400,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "मॉक्सीफ्लॉक्सासिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_083",
    "genericName": "Cefixime",
    "brandAliases": [
      "Taxim O",
      "Zifi",
      "Cefix",
      "Mahacef"
    ],
    "devanagariAliases": [
      "सेफिक्झिम",
      "सेफिक्सिम",
      "टॅक्सिम ओ",
      "झिफी",
      "महासेफ"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "suspension"
    ],
    "allowedStrengths": [
      "100mg",
      "200mg",
      "400mg",
      "50mg/5ml",
      "100mg/5ml"
    ],
    "maxDailyMg": 400,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सेफिक्झिम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_084",
    "genericName": "Cefpodoxime",
    "brandAliases": [
      "Cepodem",
      "Gudcef",
      "Monocef O"
    ],
    "devanagariAliases": [
      "सेफपोडॉक्झिम",
      "सेपोडेम",
      "गुडसेफ",
      "मोनोसेफ ओ"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "suspension"
    ],
    "allowedStrengths": [
      "100mg",
      "200mg",
      "50mg/5ml",
      "100mg/5ml"
    ],
    "maxDailyMg": 800,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सेफपोडॉक्झिम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_085",
    "genericName": "Cefuroxime",
    "brandAliases": [
      "Ceftum",
      "Altacef",
      "Zocef"
    ],
    "devanagariAliases": [
      "सेफ्युरॉक्झिम",
      "सेफ्टम",
      "अल्टासेफ",
      "झोसेफ"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension",
      "injection"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "125mg/5ml"
    ],
    "maxDailyMg": 1000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सेफ्युरॉक्झिम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_086",
    "genericName": "Ceftriaxone",
    "brandAliases": [
      "Monocef",
      "Taxim",
      "Cefaxone"
    ],
    "devanagariAliases": [
      "सेफ्ट्रायअॅक्सोन",
      "सेफ्ट्रायक्सोन",
      "मोनोसेफ",
      "टॅक्सिम"
    ],
    "form": "injection",
    "allowedForms": [
      "injection"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "1g",
      "1000mg"
    ],
    "maxDailyMg": 4000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सेफ्ट्रायअ‍ॅक्सोन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_087",
    "genericName": "Cephalexin",
    "brandAliases": [
      "Phexin",
      "Sporidex",
      "Cefakind"
    ],
    "devanagariAliases": [
      "सेफालेक्सिन",
      "फेक्सिन",
      "स्पोरिडेक्स"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet",
      "syrup",
      "suspension"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "125mg/5ml"
    ],
    "maxDailyMg": 4000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सेफालेक्सिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_088",
    "genericName": "Doxycycline",
    "brandAliases": [
      "Doxt",
      "Doxt SL",
      "Doxy",
      "Vibramycin"
    ],
    "devanagariAliases": [
      "डॉक्सीसायक्लिन",
      "डॉक्स्ट",
      "डॉक्सी"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet"
    ],
    "allowedStrengths": [
      "100mg"
    ],
    "maxDailyMg": 200,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "डॉक्सीसायक्लिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_089",
    "genericName": "Clarithromycin",
    "brandAliases": [
      "Claribid",
      "Cloff",
      "Klaricid"
    ],
    "devanagariAliases": [
      "क्लॅरिथ्रोमायसिन",
      "क्लॅरिबिड",
      "क्लॉफ"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "125mg/5ml"
    ],
    "maxDailyMg": 1000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "क्लॅरिथ्रोमायसिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_090",
    "genericName": "Clindamycin",
    "brandAliases": [
      "Dalacin C",
      "Cliface",
      "Clindac A"
    ],
    "devanagariAliases": [
      "क्लिंडामायसिन",
      "डॅलासिन सी",
      "क्लिफेस"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "gel",
      "injection"
    ],
    "allowedStrengths": [
      "150mg",
      "300mg",
      "1%"
    ],
    "maxDailyMg": 1800,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "क्लिंडामायसिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_091",
    "genericName": "Linezolid",
    "brandAliases": [
      "Lizolid",
      "Linid",
      "Alzolid"
    ],
    "devanagariAliases": [
      "लिनेझोलिड",
      "लिझोलिड",
      "लिनिड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension",
      "injection"
    ],
    "allowedStrengths": [
      "600mg"
    ],
    "maxDailyMg": 1200,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "लिनेझोलिड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_092",
    "genericName": "Nitrofurantoin",
    "brandAliases": [
      "Furadantin",
      "Niftas",
      "Martifur"
    ],
    "devanagariAliases": [
      "नायट्रोफ्युरॅन्टोइन",
      "फ्युराडॅन्टिन",
      "निफ्टास",
      "मार्टिफ्युर"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "capsule"
    ],
    "allowedStrengths": [
      "50mg",
      "100mg"
    ],
    "maxDailyMg": 400,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "नायट्रोफ्युरॅन्टोइन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_093",
    "genericName": "Metronidazole",
    "brandAliases": [
      "Metrogyl",
      "Flagyl",
      "Aristogyl"
    ],
    "devanagariAliases": [
      "मेट्रोनिडाझोल",
      "मेट्रोजिल",
      "फ्लॅजिल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "suspension",
      "gel"
    ],
    "allowedStrengths": [
      "200mg",
      "400mg",
      "200mg/5ml",
      "1%"
    ],
    "maxDailyMg": 2250,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "मेट्रोनिडाझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_094",
    "genericName": "Tinidazole",
    "brandAliases": [
      "Tiniba",
      "Fasigyn"
    ],
    "devanagariAliases": [
      "टिनिडाझोल",
      "टिनिबा",
      "फॅसिजिन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "300mg",
      "500mg"
    ],
    "maxDailyMg": 2000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "टिनिडाझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_095",
    "genericName": "Albendazole",
    "brandAliases": [
      "Zentel",
      "Bandy",
      "Noworm"
    ],
    "devanagariAliases": [
      "अल्बेंडाझोल",
      "झेन्टेल",
      "बँडी"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension"
    ],
    "allowedStrengths": [
      "400mg",
      "200mg/5ml"
    ],
    "maxDailyMg": 800,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अल्बेंडाझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_096",
    "genericName": "Ivermectin",
    "brandAliases": [
      "Ivecop",
      "Ivermec",
      "Scaboma"
    ],
    "devanagariAliases": [
      "आयव्हरमेक्टिन",
      "आयव्हेकॉप",
      "आयव्हरमेक"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "cream"
    ],
    "allowedStrengths": [
      "3mg",
      "6mg",
      "12mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "आयव्हरमेक्टिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_097",
    "genericName": "Fluconazole",
    "brandAliases": [
      "Forcan",
      "Zocon",
      "Flucos",
      "Diflucan"
    ],
    "devanagariAliases": [
      "फ्लुकोनाझोल",
      "फॉरकॅन",
      "झोकॉन",
      "फ्लुकोस"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "capsule"
    ],
    "allowedStrengths": [
      "50mg",
      "150mg",
      "200mg"
    ],
    "maxDailyMg": 400,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "फ्लुकोनाझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_098",
    "genericName": "Itraconazole",
    "brandAliases": [
      "Canditral",
      "Ity",
      "Itrasys"
    ],
    "devanagariAliases": [
      "इट्राकोनाझोल",
      "कँडिट्रल",
      "इत्रासिस"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule"
    ],
    "allowedStrengths": [
      "100mg",
      "200mg"
    ],
    "maxDailyMg": 400,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "इट्राकोनाझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_099",
    "genericName": "Terbinafine",
    "brandAliases": [
      "Terbinaforce",
      "Tyza",
      "Sebifin"
    ],
    "devanagariAliases": [
      "टर्बिनाफाइन",
      "टर्बिनाफोर्स",
      "सेबिफिन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "cream"
    ],
    "allowedStrengths": [
      "250mg",
      "1%"
    ],
    "maxDailyMg": 250,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "टर्बिनाफाइन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_100",
    "genericName": "Clotrimazole",
    "brandAliases": [
      "Candid",
      "Canesten",
      "Surfuz"
    ],
    "devanagariAliases": [
      "क्लोट्रायमाझोल",
      "कँडिड",
      "कॅनेस्टेन"
    ],
    "form": "cream",
    "allowedForms": [
      "cream",
      "ointment",
      "drops"
    ],
    "allowedStrengths": [
      "1%",
      "2%"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "क्लोट्रायमाझोल क्रीम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_101",
    "genericName": "Ketoconazole",
    "brandAliases": [
      "Nizral",
      "Ketozole",
      "KZ"
    ],
    "devanagariAliases": [
      "केटोकोनाझोल",
      "निझ्रल",
      "केटोझोल"
    ],
    "form": "cream",
    "allowedForms": [
      "cream",
      "tablet"
    ],
    "allowedStrengths": [
      "2%",
      "200mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "केटोकोनाझोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_102",
    "genericName": "Acyclovir",
    "brandAliases": [
      "Acivir",
      "Zovirax",
      "Herpex"
    ],
    "devanagariAliases": [
      "अॅसायक्लोव्हिर",
      "असायक्लोव्हिर",
      "अॅसिव्हिर",
      "झोव्हिरॅक्स"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "cream",
      "ointment"
    ],
    "allowedStrengths": [
      "200mg",
      "400mg",
      "800mg",
      "5%"
    ],
    "maxDailyMg": 4000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅसायक्लोव्हिर",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_103",
    "genericName": "Oseltamivir",
    "brandAliases": [
      "Tamiflu",
      "Antiflu",
      "Fluvir"
    ],
    "devanagariAliases": [
      "ओसेल्टामिव्हिर",
      "टॅमिफ्लू",
      "अँटीफ्लू"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "syrup"
    ],
    "allowedStrengths": [
      "75mg",
      "30mg",
      "45mg"
    ],
    "maxDailyMg": 150,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ओसेल्टामिव्हिर",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_104",
    "genericName": "Fexofenadine",
    "brandAliases": [
      "Allegra",
      "Fexova",
      "Altiva"
    ],
    "devanagariAliases": [
      "फेक्सोफेनाडिन",
      "अॅलेग्रा",
      "अलेग्रा",
      "फेक्सोव्हा"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension"
    ],
    "allowedStrengths": [
      "120mg",
      "180mg",
      "30mg/5ml"
    ],
    "maxDailyMg": 180,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "फेक्सोफेनाडिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_105",
    "genericName": "Bilastine",
    "brandAliases": [
      "Bilasure",
      "Bilazest",
      "Bila"
    ],
    "devanagariAliases": [
      "बिलास्टिन",
      "बिलाशुअर",
      "बिलाझेस्ट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup"
    ],
    "allowedStrengths": [
      "20mg",
      "10mg"
    ],
    "maxDailyMg": 20,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "बिलास्टिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_106",
    "genericName": "Loratadine",
    "brandAliases": [
      "Claritin",
      "Lorfast",
      "Lormeg"
    ],
    "devanagariAliases": [
      "लोरॅटाडिन",
      "क्लॅरिटिन",
      "लॉरफास्ट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup"
    ],
    "allowedStrengths": [
      "10mg",
      "5mg/5ml"
    ],
    "maxDailyMg": 10,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "लोरॅटाडिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_107",
    "genericName": "Hydroxyzine",
    "brandAliases": [
      "Atarax",
      "Hicope"
    ],
    "devanagariAliases": [
      "हायड्रॉक्झिझिन",
      "अॅटारॅक्स",
      "हायकॉप"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup"
    ],
    "allowedStrengths": [
      "10mg",
      "25mg",
      "10mg/5ml"
    ],
    "maxDailyMg": 100,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "हायड्रॉक्झिझिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_108",
    "genericName": "Pheniramine",
    "brandAliases": [
      "Avil"
    ],
    "devanagariAliases": [
      "फेनिरामिन",
      "अॅव्हिल",
      "अविल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "injection"
    ],
    "allowedStrengths": [
      "25mg",
      "50mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "अ‍ॅव्हिल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_109",
    "genericName": "Montelukast Levocetirizine",
    "brandAliases": [
      "Montair LC",
      "Montek LC",
      "Telekast L",
      "Leczine M"
    ],
    "devanagariAliases": [
      "मॉन्टेअर एलसी",
      "मॉन्टेक एलसी",
      "टेलिकास्ट एल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup"
    ],
    "allowedStrengths": [
      "10mg/5mg",
      "4mg/2.5mg/5ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "मॉन्टेअर एलसी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_110",
    "genericName": "Montelukast Fexofenadine",
    "brandAliases": [
      "Montair FX",
      "Allegra M",
      "Telekast F"
    ],
    "devanagariAliases": [
      "मॉन्टेअर एफएक्स",
      "अॅलेग्रा एम",
      "टेलिकास्ट एफ"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "10mg/120mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "मॉन्टेअर एफएक्स",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_111",
    "genericName": "Ambroxol",
    "brandAliases": [
      "Mucolite",
      "Ambrolite",
      "Mucosolvan"
    ],
    "devanagariAliases": [
      "अॅम्ब्रॉक्सॉल",
      "अम्ब्रॉक्सॉल",
      "म्युकोलाइट",
      "अॅम्ब्रोलाइट"
    ],
    "form": "syrup",
    "allowedForms": [
      "syrup",
      "tablet",
      "drops"
    ],
    "allowedStrengths": [
      "30mg/5ml",
      "30mg",
      "15mg/5ml"
    ],
    "maxDailyMg": 120,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅम्ब्रॉक्सॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_112",
    "genericName": "Acetylcysteine",
    "brandAliases": [
      "Mucomix",
      "Mucinac"
    ],
    "devanagariAliases": [
      "अॅसिटिलसिस्टीन",
      "म्युकोमिक्स",
      "म्युसिनॅक"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "sachet",
      "injection"
    ],
    "allowedStrengths": [
      "600mg",
      "200mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "अ‍ॅसिटिलसिस्टीन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_113",
    "genericName": "Bromhexine",
    "brandAliases": [
      "Ascoril",
      "Bisolvon",
      "Bromex"
    ],
    "devanagariAliases": [
      "ब्रोमहेक्सिन",
      "अॅस्कॉरिल",
      "बिसोल्व्हॉन"
    ],
    "form": "syrup",
    "allowedForms": [
      "syrup",
      "tablet"
    ],
    "allowedStrengths": [
      "4mg/5ml",
      "8mg"
    ],
    "maxDailyMg": 48,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ब्रोमहेक्सिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_114",
    "genericName": "Levosalbutamol",
    "brandAliases": [
      "Levolin",
      "Xopenex"
    ],
    "devanagariAliases": [
      "लेव्होसाल्ब्युटामॉल",
      "लेव्होलिन"
    ],
    "form": "inhaler",
    "allowedForms": [
      "inhaler",
      "syrup",
      "tablet"
    ],
    "allowedStrengths": [
      "50mcg",
      "1mg/5ml",
      "1mg",
      "2mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "लेव्होसाल्ब्युटामॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_115",
    "genericName": "Ipratropium Levosalbutamol",
    "brandAliases": [
      "Duolin",
      "Combivent"
    ],
    "devanagariAliases": [
      "इप्राट्रोपियम लेव्होसाल्ब्युटामॉल",
      "ड्युओलिन",
      "ड्युओलिन इनहेलर"
    ],
    "form": "inhaler",
    "allowedForms": [
      "inhaler"
    ],
    "allowedStrengths": [
      "20mcg/50mcg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "ड्युओलिन इनहेलर",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_116",
    "genericName": "Budesonide",
    "brandAliases": [
      "Budecort",
      "Pulmicort"
    ],
    "devanagariAliases": [
      "ब्युडेसोनाइड",
      "ब्युडेकॉर्ट",
      "पल्मीकॉर्ट"
    ],
    "form": "inhaler",
    "allowedForms": [
      "inhaler",
      "spray"
    ],
    "allowedStrengths": [
      "100mcg",
      "200mcg",
      "400mcg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "ब्युडेसोनाइड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_117",
    "genericName": "Budesonide Formoterol",
    "brandAliases": [
      "Foracort",
      "Symbicort",
      "Budamate"
    ],
    "devanagariAliases": [
      "फोराकॉर्ट",
      "सिम्बिकॉर्ट",
      "ब्युडामेट"
    ],
    "form": "inhaler",
    "allowedForms": [
      "inhaler"
    ],
    "allowedStrengths": [
      "100mcg/6mcg",
      "200mcg/6mcg",
      "400mcg/6mcg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "फोराकॉर्ट इनहेलर",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_118",
    "genericName": "Fluticasone Salmeterol",
    "brandAliases": [
      "Seroflo",
      "Seretide",
      "Advair"
    ],
    "devanagariAliases": [
      "सेरोफ्लो",
      "सेरेटाइड"
    ],
    "form": "inhaler",
    "allowedForms": [
      "inhaler"
    ],
    "allowedStrengths": [
      "125mcg/25mcg",
      "250mcg/25mcg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "सेरोफ्लो इनहेलर",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_119",
    "genericName": "Tiotropium",
    "brandAliases": [
      "Tiova",
      "Spiriva"
    ],
    "devanagariAliases": [
      "टायोट्रोपियम",
      "टिओव्हा",
      "स्पिरिव्हा"
    ],
    "form": "inhaler",
    "allowedForms": [
      "inhaler"
    ],
    "allowedStrengths": [
      "9mcg",
      "18mcg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "टायोट्रोपियम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_120",
    "genericName": "Fluticasone Nasal Spray",
    "brandAliases": [
      "Flonase",
      "Flomist",
      "Avamys"
    ],
    "devanagariAliases": [
      "फ्लुटिकासोन",
      "फ्लोनेझ",
      "फ्लोमिस्ट",
      "अॅव्हॅमिस"
    ],
    "form": "spray",
    "allowedForms": [
      "spray"
    ],
    "allowedStrengths": [
      "50mcg",
      "27.5mcg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "नाकाचा स्प्रे",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_121",
    "genericName": "Oxymetazoline",
    "brandAliases": [
      "Otrivin O",
      "Nasivion",
      "Zoamet"
    ],
    "devanagariAliases": [
      "ऑक्सिमेटाझोलिन",
      "ऑट्रिव्हिन ओ",
      "नॅसिविऑन"
    ],
    "form": "drops",
    "allowedForms": [
      "drops",
      "spray"
    ],
    "allowedStrengths": [
      "0.05%",
      "0.025%"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "नाकाचे थेंब",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_122",
    "genericName": "Xylometazoline",
    "brandAliases": [
      "Otrivin",
      "Otrinoz",
      "Xylomist"
    ],
    "devanagariAliases": [
      "झायलोमेटाझोलिन",
      "ऑट्रिव्हिन",
      "ऑट्रिनोझ"
    ],
    "form": "drops",
    "allowedForms": [
      "drops",
      "spray"
    ],
    "allowedStrengths": [
      "0.1%",
      "0.05%"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "ऑट्रिव्हिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_123",
    "genericName": "Prednisolone",
    "brandAliases": [
      "Wysolone",
      "Omnacortil",
      "Predmet"
    ],
    "devanagariAliases": [
      "प्रेडनिसोलोन",
      "वायसोलोन",
      "ओम्नाकॉर्टिल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "drops"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg",
      "20mg",
      "5mg/5ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "प्रेडनिसोलोन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_124",
    "genericName": "Methylprednisolone",
    "brandAliases": [
      "Medrol",
      "Solu-Medrol"
    ],
    "devanagariAliases": [
      "मिथाइलप्रेडनिसोलोन",
      "मेड्रॉल",
      "सोल्यु-मेड्रॉल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "injection"
    ],
    "allowedStrengths": [
      "4mg",
      "8mg",
      "16mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "मेड्रॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_125",
    "genericName": "Deflazacort",
    "brandAliases": [
      "Defcort",
      "Enzocort",
      "Mahacort DZ"
    ],
    "devanagariAliases": [
      "डेफ्लाझाकॉर्ट",
      "डेफकॉर्ट",
      "एन्झोकॉर्ट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "suspension"
    ],
    "allowedStrengths": [
      "6mg",
      "12mg",
      "30mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "डेफ्लाझाकॉर्ट",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_126",
    "genericName": "Dexamethasone",
    "brandAliases": [
      "Dexona",
      "Decdan"
    ],
    "devanagariAliases": [
      "डेक्सामेथासोन",
      "डेक्सोना",
      "डेक्डॅन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "injection",
      "drops"
    ],
    "allowedStrengths": [
      "0.5mg",
      "4mg",
      "4mg/ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "डेक्सामेथासोन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_127",
    "genericName": "Betamethasone",
    "brandAliases": [
      "Betnesol",
      "Betnovate"
    ],
    "devanagariAliases": [
      "बेटामेथासोन",
      "बेटनेसॉल",
      "बेटनोव्हेट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "cream",
      "ointment",
      "drops"
    ],
    "allowedStrengths": [
      "0.5mg",
      "0.1%"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "बेटनेसॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_128",
    "genericName": "Loperamide",
    "brandAliases": [
      "Roko",
      "Imodium",
      "Lopamide"
    ],
    "devanagariAliases": [
      "लोपेरामाइड",
      "रोको",
      "इमोडियम"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet"
    ],
    "allowedStrengths": [
      "2mg"
    ],
    "maxDailyMg": 16,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "लोपेरामाइड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_129",
    "genericName": "Racecadotril",
    "brandAliases": [
      "Redotil",
      "Enuff",
      "Racedot"
    ],
    "devanagariAliases": [
      "रेसेकॅडोट्रिल",
      "रेडोटिल",
      "इनफ"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "sachet"
    ],
    "allowedStrengths": [
      "100mg",
      "10mg",
      "30mg"
    ],
    "maxDailyMg": 300,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "रेसेकॅडोट्रिल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_130",
    "genericName": "Lactulose",
    "brandAliases": [
      "Duphalac",
      "Looz",
      "Livoluk"
    ],
    "devanagariAliases": [
      "लॅक्ट्युलोज",
      "ड्युफालॅक",
      "लूझ"
    ],
    "form": "syrup",
    "allowedForms": [
      "syrup"
    ],
    "allowedStrengths": [
      "10g/15ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "ड्युफालॅक सिरप",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_131",
    "genericName": "Bisacodyl",
    "brandAliases": [
      "Dulcolax",
      "Dulcoflex"
    ],
    "devanagariAliases": [
      "बायसाकोडिल",
      "डल्कोलॅक्स",
      "डल्कोफ्लेक्स"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg"
    ],
    "maxDailyMg": 15,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "बायसाकोडिल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_132",
    "genericName": "Ispaghula Husk",
    "brandAliases": [
      "Isabgol",
      "Fybogel",
      "Sat Isabgol"
    ],
    "devanagariAliases": [
      "इसबगोल",
      "फायबोजेल"
    ],
    "form": "sachet",
    "allowedForms": [
      "sachet"
    ],
    "allowedStrengths": [
      "3.5g",
      "5g"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "इसबगोल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_133",
    "genericName": "Ursodeoxycholic Acid",
    "brandAliases": [
      "Udiliv",
      "Ursocol",
      "Udihep"
    ],
    "devanagariAliases": [
      "उडिलिव्ह",
      "अर्सोकॉल",
      "अर्सोडिऑक्सीकोलिक अॅसिड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "150mg",
      "300mg",
      "450mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "उडिलिव्ह",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_134",
    "genericName": "Saccharomyces Boulardii",
    "brandAliases": [
      "Econorm",
      "Stibs"
    ],
    "devanagariAliases": [
      "इकोनॉर्म",
      "स्टिब्स"
    ],
    "form": "sachet",
    "allowedForms": [
      "sachet",
      "capsule"
    ],
    "allowedStrengths": [
      "250mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "इकोनॉर्म",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_135",
    "genericName": "Lactic Acid Bacillus",
    "brandAliases": [
      "Sporlac",
      "Vizylac",
      "Darolac"
    ],
    "devanagariAliases": [
      "स्पोरलॅक",
      "व्हिझिलॅक",
      "डॅरोलॅक"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "capsule",
      "sachet"
    ],
    "allowedStrengths": [
      "60million",
      "120million"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "स्पोरलॅक",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_136",
    "genericName": "Metoclopramide",
    "brandAliases": [
      "Perinorm",
      "Reglan"
    ],
    "devanagariAliases": [
      "मेटोक्लोप्रामाइड",
      "पेरिनॉर्म",
      "रेग्लॅन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "injection"
    ],
    "allowedStrengths": [
      "10mg",
      "5mg/5ml"
    ],
    "maxDailyMg": 30,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "मेटोक्लोप्रामाइड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_137",
    "genericName": "Betahistine",
    "brandAliases": [
      "Vertin",
      "Betavert",
      "Zevert"
    ],
    "devanagariAliases": [
      "बीटाहिस्टिन",
      "व्हर्टिन",
      "बिटाव्हर्ट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "8mg",
      "16mg",
      "24mg"
    ],
    "maxDailyMg": 48,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "बीटाहिस्टिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_138",
    "genericName": "Cinnarizine",
    "brandAliases": [
      "Stugeron",
      "Vertigon"
    ],
    "devanagariAliases": [
      "सिनारिझिन",
      "स्टुजेरॉन",
      "व्हर्टिगॉन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "25mg",
      "75mg"
    ],
    "maxDailyMg": 225,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सिनारिझिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_139",
    "genericName": "Flunarizine",
    "brandAliases": [
      "Sibelium",
      "Flunarin",
      "Migranil"
    ],
    "devanagariAliases": [
      "फ्लुनारिझिन",
      "सिबेलियम",
      "मिग्रॅनिल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg"
    ],
    "maxDailyMg": 10,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "फ्लुनारिझिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_140",
    "genericName": "Sumatriptan",
    "brandAliases": [
      "Suminat",
      "Imitrex"
    ],
    "devanagariAliases": [
      "सुमाट्रिप्टॅन",
      "सुमिनाट",
      "इमिट्रेक्स"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "spray"
    ],
    "allowedStrengths": [
      "25mg",
      "50mg",
      "100mg"
    ],
    "maxDailyMg": 200,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सुमाट्रिप्टॅन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_141",
    "genericName": "Alprazolam",
    "brandAliases": [
      "Alprax",
      "Restyl",
      "Trika"
    ],
    "devanagariAliases": [
      "अल्प्राझोलम",
      "अल्प्रॅक्स",
      "रेस्टिल",
      "ट्रायका"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "0.25mg",
      "0.5mg",
      "1mg"
    ],
    "maxDailyMg": 4,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अल्प्राझोलम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_142",
    "genericName": "Clonazepam",
    "brandAliases": [
      "Petril",
      "Lonazep",
      "Clonotril"
    ],
    "devanagariAliases": [
      "क्लोनाझेपाम",
      "पेट्रिल",
      "लोनाझेप",
      "क्लोनोट्रिल"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "0.25mg",
      "0.5mg",
      "1mg",
      "2mg"
    ],
    "maxDailyMg": 20,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "क्लोनाझेपाम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_143",
    "genericName": "Escitalopram",
    "brandAliases": [
      "Nexito",
      "Cipralex",
      "Stalopam"
    ],
    "devanagariAliases": [
      "एस्सिटालोप्राम",
      "नेक्सिटो",
      "स्टॅलोपॅम"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "5mg",
      "10mg",
      "20mg"
    ],
    "maxDailyMg": 20,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "एस्सिटालोप्राम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_144",
    "genericName": "Sertraline",
    "brandAliases": [
      "Serta",
      "Zoloft",
      "Daxid"
    ],
    "devanagariAliases": [
      "सर्ट्रालिन",
      "सर्टा",
      "झोलॉफ्ट",
      "डॅक्सिड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "25mg",
      "50mg",
      "100mg"
    ],
    "maxDailyMg": 200,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "सर्ट्रालिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_145",
    "genericName": "Amitriptyline",
    "brandAliases": [
      "Tryptomer",
      "Amitone",
      "Eliwel"
    ],
    "devanagariAliases": [
      "अॅमिट्रिप्टीलिन",
      "ट्रिप्टोमर",
      "अॅमिटोन"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "10mg",
      "25mg",
      "50mg",
      "75mg"
    ],
    "maxDailyMg": 150,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅमिट्रिप्टीलिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_146",
    "genericName": "Pregabalin",
    "brandAliases": [
      "Pregalin",
      "Lyrica",
      "Maxgalin"
    ],
    "devanagariAliases": [
      "प्रेगाबालिन",
      "प्रेगॅलिन",
      "मॅक्सगॅलिन"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet"
    ],
    "allowedStrengths": [
      "75mg",
      "150mg",
      "300mg"
    ],
    "maxDailyMg": 600,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "प्रेगाबालिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_147",
    "genericName": "Gabapentin",
    "brandAliases": [
      "Gabantin",
      "Neurontin",
      "Gabapin"
    ],
    "devanagariAliases": [
      "गॅबापेंटिन",
      "गॅबॅन्टिन",
      "गॅबापिन"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet"
    ],
    "allowedStrengths": [
      "100mg",
      "300mg",
      "400mg"
    ],
    "maxDailyMg": 3600,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "गॅबापेंटिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_148",
    "genericName": "Levetiracetam",
    "brandAliases": [
      "Levipil",
      "Keppra",
      "Levera"
    ],
    "devanagariAliases": [
      "लेव्हेटिरासेटम",
      "लेव्हिपिल",
      "लेव्हेरा"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup",
      "injection"
    ],
    "allowedStrengths": [
      "250mg",
      "500mg",
      "750mg",
      "1000mg",
      "100mg/ml"
    ],
    "maxDailyMg": 3000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "लेव्हेटिरासेटम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_149",
    "genericName": "Sodium Valproate",
    "brandAliases": [
      "Valparin",
      "Encorate",
      "Torvate"
    ],
    "devanagariAliases": [
      "सोडियम व्हॅल्प्रोएट",
      "व्हॅल्पारिन",
      "एन्कोरेट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "syrup"
    ],
    "allowedStrengths": [
      "200mg",
      "300mg",
      "500mg",
      "200mg/5ml"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "सोडियम व्हॅल्प्रोएट",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_150",
    "genericName": "Methylcobalamin",
    "brandAliases": [
      "Mecobalamin",
      "Neurobion Forte",
      "Nurokind",
      "Methycobal"
    ],
    "devanagariAliases": [
      "मिथिलकोबालामिन",
      "मेकोबालामिन",
      "न्युरोबियॉन फोर्टे",
      "न्युरोकाइंड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "capsule",
      "injection"
    ],
    "allowedStrengths": [
      "500mcg",
      "1500mcg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "मिथिलकोबालामिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_151",
    "genericName": "Folic Acid",
    "brandAliases": [
      "Folvite"
    ],
    "devanagariAliases": [
      "फॉलिक अॅसिड",
      "फॉलिक एसिड",
      "फोल्व्हाइट"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "5mg",
      "400mcg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "फॉलिक अ‍ॅसिड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_152",
    "genericName": "Ascorbic Acid",
    "brandAliases": [
      "Limcee",
      "Celin",
      "Vitamin C"
    ],
    "devanagariAliases": [
      "अस्कॉर्बिक अॅसिड",
      "लिम्सी",
      "सेलिन",
      "व्हिटॅमिन सी"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "drops"
    ],
    "allowedStrengths": [
      "500mg",
      "100mg"
    ],
    "maxDailyMg": 2000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "व्हिटॅमिन सी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_153",
    "genericName": "Multivitamin B-Complex",
    "brandAliases": [
      "Becosules",
      "Zincovit",
      "Supradyn",
      "A to Z"
    ],
    "devanagariAliases": [
      "मल्टीव्हिटॅमिन",
      "बिकोस्यूल्स",
      "झिंकोव्हिट",
      "सुप्राडिन"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet",
      "syrup"
    ],
    "allowedStrengths": [
      "standard"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "मल्टीव्हिटॅमिन गोळी",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_154",
    "genericName": "Allopurinol",
    "brandAliases": [
      "Zyloric",
      "Ciploric"
    ],
    "devanagariAliases": [
      "अॅलोप्युरिनॉल",
      "झायलोरिक",
      "सिप्लोरिक"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "100mg",
      "300mg"
    ],
    "maxDailyMg": 800,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "अ‍ॅलोप्युरिनॉल",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_155",
    "genericName": "Febuxostat",
    "brandAliases": [
      "Febustat",
      "Fabulas",
      "Zurig"
    ],
    "devanagariAliases": [
      "फेब्युक्सोस्टॅट",
      "फेब्युस्टॅट",
      "झुरिग"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet"
    ],
    "allowedStrengths": [
      "40mg",
      "80mg"
    ],
    "maxDailyMg": 80,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "फेब्युक्सोस्टॅट",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_156",
    "genericName": "Tamsulosin",
    "brandAliases": [
      "Urimax",
      "Veltam",
      "Flomax"
    ],
    "devanagariAliases": [
      "टॅमसुलोसिन",
      "युरिमॅक्स",
      "व्हेल्टॅम"
    ],
    "form": "capsule",
    "allowedForms": [
      "capsule",
      "tablet"
    ],
    "allowedStrengths": [
      "0.4mg",
      "0.2mg"
    ],
    "maxDailyMg": 0.8,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "टॅमसुलोसिन",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_157",
    "genericName": "Tranexamic Acid",
    "brandAliases": [
      "Pause",
      "Tranostat",
      "Texakind"
    ],
    "devanagariAliases": [
      "ट्रॅनेक्झामिक अॅसिड",
      "पॉझ",
      "ट्रॅनोस्टॅट",
      "टेक्साकाइंड"
    ],
    "form": "tablet",
    "allowedForms": [
      "tablet",
      "injection"
    ],
    "allowedStrengths": [
      "500mg",
      "250mg"
    ],
    "maxDailyMg": 4000,
    "maxDailyMgSource": "NLEM India adult standard (NEEDS_CLINICAL_REVIEW)",
    "marathiHint": "ट्रॅनेक्झामिक अ‍ॅसिड",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_158",
    "genericName": "Potassium Citrate",
    "brandAliases": [
      "Alkasol",
      "Potrate",
      "Urikind K"
    ],
    "devanagariAliases": [
      "पोटॅशियम सायट्रेट",
      "अल्कासॉल",
      "पॉट्रेट"
    ],
    "form": "syrup",
    "allowedForms": [
      "syrup",
      "tablet"
    ],
    "allowedStrengths": [
      "1100mg/5ml",
      "1080mg"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "अल्कासॉल सिरप",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_159",
    "genericName": "Tobramycin",
    "brandAliases": [
      "Tobrex",
      "Tobacin"
    ],
    "devanagariAliases": [
      "टोब्रामायसिन",
      "टोब्रेक्स",
      "टोबासिन"
    ],
    "form": "drops",
    "allowedForms": [
      "drops",
      "ointment"
    ],
    "allowedStrengths": [
      "0.3%"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "टोब्रामायसिन थेंब",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  },
  {
    "drugId": "SYN_MED_160",
    "genericName": "Fusidic Acid",
    "brandAliases": [
      "Fucidin",
      "Fusiwal"
    ],
    "devanagariAliases": [
      "फ्युसिडिक अॅसिड",
      "फ्युसिडिन",
      "फ्युसिवॉल"
    ],
    "form": "cream",
    "allowedForms": [
      "cream",
      "ointment"
    ],
    "allowedStrengths": [
      "2%"
    ],
    "maxDailyMg": null,
    "maxDailyMgSource": null,
    "marathiHint": "फ्युसिडिक अ‍ॅसिड क्रीम",
    "reviewStatus": "NEEDS_CLINICAL_REVIEW"
  }
] as unknown as readonly DrugEntry[];
