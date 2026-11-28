/**
 * Synthetic frontend integration fixtures for React + TypeScript frontend builders.
 * Safe to use before external Google Speech/TTS/Translation services are enabled.
 */
export const SYNTHETIC_INTEGRATION_FIXTURES = {
  demoDoctorCredentials: {
    email: 'dr.kulkarni@vani.demo',
    password: 'VaniDemoPassword!2026',
    note: 'Synthetic local development credentials only.',
  },
  patientMarathiTranscripts: {
    feverAndHeadache: 'मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे, पण उलटी नाही. पेनिसिलिनची अ‍ॅलर्जी आहे.',
    uncertainCough: 'कदाचित मला तीन दिवसांपासून खोकला आणि सर्दी वाटते, पण ताप नाही.',
    improvementAppend: 'मला थोडा घसादुखी पण आहे.',
    improvementContradiction: 'मला ताप नाही.',
    improvementReplaceAll: 'मला चार दिवसांपासून फक्त खोकला आहे, ताप नाही.',
  },
  doctorDictations: {
    validSingleEnglish: 'Tab Paracetamol 500mg 1 tablet 1-0-1 after food for 5 days',
    validMultiHinglish:
      'Tab Paracetamol 500mg 1 tablet subah raat khane ke baad 5 din ke liye\nTab Pantoprazole 40mg 1 tablet subah khali pet 7 days',
    blockingMissingFields: 'Tab Paracetamol 500mg BD',
    blockingUnknownMedicine: 'Tab ParacetaXYZ 500mg 1 tablet 1-0-1 after food 5 days',
    reviewRequiredAlias: 'Tab Dolo 650mg 1 tablet 1-0-1 after food for 3 days',
  },
  teachbackMarathiAnswers: {
    correctAfterFood: 'जेवणानंतर',
    wrongBeforeFood: 'जेवणापूर्वी',
    contradictoryFood: 'जेवणापूर्वी आणि जेवणानंतर',
    uncertainRecognition: 'माहित नाही',
    correctOneTablet: 'एक गोळी',
    correctMorningAndNight: 'सकाळी आणि रात्री',
    incompleteMorningOnly: 'सकाळी',
    correctFiveDays: '५ दिवस',
  },
} as const;
