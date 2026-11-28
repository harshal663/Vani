export type Language = "mr" | "hi" | "en";

export function isDevanagari(lang: Language): boolean {
  return lang === "mr" || lang === "hi";
}

export interface TranslationBundle {
  topBar: {
    brandTitle: string;
    steps: {
      consent: string;
      intake: string;
      carePlan: string;
      teachback: string;
    };
  };
  consent: {
    title: string;
    listenBtn: string;
    listeningLabel: string;
    stopBtn: string;
    spokenText: string;
    privacyHeading: string;
    privacyPoints: [string, string, string];
    agreeBtn: string;
    deletedBanner: string;
  };
  intake: {
    chiefPrompt: string;
    q1Prompt: string;
    q2Prompt: string;
    tapFallbackTitle: string;
    tapFallbackHint: string;
    confirmTitle: string;
    replayBtn: string;
    retryBtn: string;
    confirmBtn: string;
    submitFallbackBtn: string;
    durationLabel: string;
    allergyLabel: string;
  };
  waiting: {
    sentHeading: string;
    sentBody: string;
    recordedTitle: string;
    waitNotice: string;
    liveSyncActive: string;
    demoLockBtn: string;
  };
  carePlan: {
    title: string;
    versionLabel: string;
    amendedTag: string;
    speakingChip: string;
    stopBtn: string;
    listenAllBtn: string;
    listenCardBtn: string;
    pauseCardBtn: string;
    shareFamilyBtn: string;
    deleteDataBtn: string;
    startTeachbackBtn: string;
    deleteModalTitle: string;
    deleteModalBody: string;
    cancelBtn: string;
    confirmDeleteBtn: string;
    foodLabels: {
      after: string;
      before: string;
      empty: string;
      with: string;
    };
    slotLabels: {
      M: string;
      A: string;
      N: string;
    };
    daysUnit: string;
  };
  teachback: {
    questionHint: string;
    passTitle: string;
    passBody: string;
    retryTitle: string;
    retryBody: string;
    retryPromptBtn: string;
    nextMedBtn: string;
    finishBtn: string;
    summaryTitle: string;
    summaryPassedBody: string;
  };
  escalation: {
    badgeLabel: string;
    title: string;
    body: string;
    callClinicBtn: string;
    shareWhatsAppBtn: string;
    clinicPhone: string;
  };
  reminders: {
    title: string;
    subtitle: string;
    scheduleHeading: string;
    enableAlertsBtn: string;
    alertsEnabledLabel: string;
    alertsDeniedLabel: string;
    alertsUnsupportedLabel: string;
    addCalendarBtn: string;
  };
  voice: {
    pressToSpeak: string;
    listening: string;
    stopDone: string;
    processing: string;
    cancel: string;
    micUnavailable: string;
    permissionDeniedHint: string;
    unsupportedHint: string;
    noSpeechHint: string;
    networkHint: string;
    noisyFallbackNudge: string;
  };
  sync: {
    disconnectedMsg: string;
    retryBtn: string;
    loadingLabel: string;
  };
}

export const TRANSLATIONS: Record<Language, TranslationBundle> = {
  mr: {
    topBar: {
      brandTitle: "वाणी",
      steps: {
        consent: "संमती",
        intake: "लक्षणे",
        carePlan: "औषधे",
        teachback: "पडताळणी",
      },
    },
    consent: {
      title: "आपला संवाद सुरू करण्यापूर्वी",
      listenBtn: "माहिती ऐका",
      listeningLabel: "वाणी बोलत आहे...",
      stopBtn: "थांबवा",
      spokenText:
        "नमस्कार. तुमचा त्रास आणि औषधांची माहिती डॉक्टर व तुम्हाला समजण्यासाठी तुमचा आवाज फक्त आत्तापुरता वापरला जाईल. आवाज साठवला जाणार नाही.",
      privacyHeading: "तुमची गोपनीयता आमची जबाबदारी",
      privacyPoints: [
        "तुमचा आवाज कुठेही कायमचा साठवला जात नाही.",
        "माहिती फक्त तुमच्या उपचारासाठी डॉक्टरांशी शेअर केली जाते.",
        "तुम्ही कधीही तुमची सर्व माहिती एका क्लिकवर पुसू शकता.",
      ],
      agreeBtn: "मान्य आहे, पुढे चला",
      deletedBanner: "तुमची सर्व वैयक्तिक माहिती सुरक्षितपणे पुसली गेली आहे.",
    },
    intake: {
      chiefPrompt: "तुम्हाला काय त्रास होत आहे?",
      q1Prompt: "हा त्रास किती दिवसांपासून आहे? ताप आहे का?",
      q2Prompt: "कोणत्या औषधाची ॲलर्जी आहे का? सध्या दुसऱ्या गोळ्या चालू आहेत का?",
      tapFallbackTitle: "बोलण्यात अडचण येत आहे का?",
      tapFallbackHint: "तुम्ही खालील पर्यायांवर टॅप करूनही माहिती देऊ शकता.",
      confirmTitle: "तुम्ही सांगितलेली माहिती तपासा",
      replayBtn: "पुन्हा ऐका",
      retryBtn: "पुन्हा सांगा",
      confirmBtn: "बरोबर आहे, पुढे चला",
      submitFallbackBtn: "निवडलेली माहिती पाठवा",
      durationLabel: "कालावधी",
      allergyLabel: "ॲलर्जी / चालू औषधे",
    },
    waiting: {
      sentHeading: "तुमची माहिती डॉक्टरांकडे पोहोचली आहे",
      sentBody:
        "डॉक्टर तुमची लक्षणे पाहत आहेत. कृपया थोडा वेळ प्रतीक्षा करा, औषधांची यादी लवकरच येथे दिसेल.",
      recordedTitle: "नोंदवलेली माहिती",
      waitNotice: "साधारण प्रतीक्षा वेळ: २ ते ५ मिनिटे",
      liveSyncActive: "डॉक्टर स्क्रीनशी थेट जोडले आहे",
      demoLockBtn: "डेमो: डॉक्टर औषधे लॉक करा",
    },
    carePlan: {
      title: "तुमची औषधांची योजना",
      versionLabel: "आवृत्ती",
      amendedTag: "सुधारित",
      speakingChip: "वाचून दाखवत आहे",
      stopBtn: "थांबवा",
      listenAllBtn: "सगळी औषधे ऐका",
      listenCardBtn: "ऐका",
      pauseCardBtn: "थांबवा",
      shareFamilyBtn: "कुटुंबासोबत शेअर करा",
      deleteDataBtn: "माझी माहिती पुसा",
      startTeachbackBtn: "औषधे समजली का ते तपासूया",
      deleteModalTitle: "सर्व माहिती कायमची पुसायची का?",
      deleteModalBody:
        "तुमची लक्षणे, आवाज नोंदी आणि औषधांची माहिती या डिव्हाइसवरून तात्काळ काढून टाकली जाईल.",
      cancelBtn: "रद्द करा",
      confirmDeleteBtn: "होय, माहिती पुसा",
      foodLabels: {
        after: "जेवणानंतर",
        before: "जेवणापूर्वी",
        empty: "रिकाम्या पोटी",
        with: "जेवणासोबत",
      },
      slotLabels: {
        M: "सकाळी",
        A: "दुपारी",
        N: "रात्री",
      },
      daysUnit: "दिवस",
    },
    teachback: {
      questionHint: "कृपया ही गोळी केव्हा आणि कशी घ्यायची ते आपल्या शब्दांत सांगा.",
      passTitle: "शाब्बास! अगदी बरोबर सांगितले",
      passBody: "तुम्हाला या औषधाची वेळ आणि पद्धत अचूक समजली आहे.",
      retryTitle: "काही हरकत नाही, आपण पुन्हा एकदा ऐकूया",
      retryBody:
        "औषधाची वेळ नीट लक्षात राहावी म्हणून खालील सूचना पुन्हा ऐका आणि सांगा.",
      retryPromptBtn: "पुन्हा प्रयत्न करा",
      nextMedBtn: "पुढील औषध",
      finishBtn: "पूर्ण झाले",
      summaryTitle: "खूप छान! तुमची तपासणी पूर्ण झाली",
      summaryPassedBody:
        "तुम्ही सर्व औषधे नीट समजावून सांगितली आहेत. वेळेवर औषधे घ्या आणि काळजी घ्या.",
    },
    escalation: {
      badgeLabel: "फार्मसिस्ट / डॉक्टर मदत आवश्यक",
      title: "ही गोळी घेण्यापूर्वी कृपया खात्री करून घ्या",
      body: "काही हरकत नाही — या औषधाची वेळ किंवा मात्रा नीट समजण्यासाठी कृपया क्लिनिकला फोन करा किंवा कुटुंबातील सदस्याला ही माहिती पाठवा.",
      callClinicBtn: "क्लिनिकला फोन करा",
      shareWhatsAppBtn: "WhatsApp वर शेअर करा",
      clinicPhone: "+912025550199",
    },
    reminders: {
      title: "औषधांच्या वेळेचे स्मरणपत्र",
      subtitle: "वेळेवर औषध घेण्यासाठी अलर्ट किंवा कॅलेंडर जोडा.",
      scheduleHeading: "दैनिक वेळापत्रक",
      enableAlertsBtn: "सूचना सुरू करा",
      alertsEnabledLabel: "सूचना सुरू आहेत",
      alertsDeniedLabel: "ब्राउझर सूचना बंद आहेत",
      alertsUnsupportedLabel: "या डिव्हाइसवर थेट सूचना उपलब्ध नाहीत",
      addCalendarBtn: "कॅलेंडरमध्ये जोडा (.ics)",
    },
    voice: {
      pressToSpeak: "बोलण्यासाठी दाबा",
      listening: "ऐकत आहे... बोला",
      stopDone: "बोलून झाले",
      processing: "समजून घेत आहे...",
      cancel: "रद्द करा",
      micUnavailable: "माइक उपलब्ध नाही",
      permissionDeniedHint:
        "कृपया ब्राउझर सेटिंग्जमधून माइकची परवानगी द्या किंवा खाली टॅप करा.",
      unsupportedHint:
        "या ब्राउझरवर आवाज ओळख उपलब्ध नाही. कृपया खालील पर्याय निवडा.",
      noSpeechHint: "आवाज ऐकू आला नाही. कृपया माइकजवळ स्पष्ट बोला.",
      networkHint: "इंटरनेट अडचण आली आहे. पुन्हा प्रयत्न करा किंवा टॅप करा.",
      noisyFallbackNudge:
        "आज आजूबाजूला गोंगाट वाटतोय का? तुम्ही टॅप करूनही निवडू शकता.",
    },
    sync: {
      disconnectedMsg: "डॉक्टर सर्व्हरशी संपर्क तुटला आहे.",
      retryBtn: "पुन्हा जोडा",
      loadingLabel: "माहिती तपासत आहे...",
    },
  },

  hi: {
    topBar: {
      brandTitle: "वाणी",
      steps: {
        consent: "सहमति",
        intake: "लक्षण",
        carePlan: "दवाइयाँ",
        teachback: "पुष्टि",
      },
    },
    consent: {
      title: "अपनी बातचीत शुरू करने से पहले",
      listenBtn: "जानकारी सुनें",
      listeningLabel: "वाणी बोल रही है...",
      stopBtn: "रोकें",
      spokenText:
        "नमस्कार। आपकी तकलीफ़ और दवाइयों की जानकारी डॉक्टर और आपको समझाने के लिए आपकी आवाज़ केवल अभी के लिए इस्तेमाल की जाएगी। आवाज़ कहीं सेव नहीं की जाएगी।",
      privacyHeading: "आपकी गोपनीयता हमारी ज़िम्मेदारी",
      privacyPoints: [
        "आपकी आवाज़ कहीं भी स्थायी रूप से सेव नहीं की जाती।",
        "जानकारी केवल आपके इलाज के लिए डॉक्टर के साथ साझा की जाती है।",
        "आप कभी भी एक क्लिक में अपनी सारी जानकारी मिटा सकते हैं।",
      ],
      agreeBtn: "सहमत हूँ, आगे बढ़ें",
      deletedBanner: "आपकी सभी व्यक्तिगत जानकारी सुरक्षित रूप से मिटा दी गई है।",
    },
    intake: {
      chiefPrompt: "आपको क्या तकलीफ़ हो रही है?",
      q1Prompt: "यह तकलीफ़ कितने दिनों से है? क्या बुखार है?",
      q2Prompt: "क्या किसी दवाई से एलर्जी है? क्या अभी कोई अन्य गोलियाँ चल रही हैं?",
      tapFallbackTitle: "बोलने में कठिनाई हो रही है?",
      tapFallbackHint: "आप नीचे दिए गए विकल्पों पर टैप करके भी जानकारी दे सकते हैं।",
      confirmTitle: "आपकी बताई हुई जानकारी जाँचें",
      replayBtn: "फिर से सुनें",
      retryBtn: "फिर से बोलें",
      confirmBtn: "सही है, आगे बढ़ें",
      submitFallbackBtn: "चुनी हुई जानकारी भेजें",
      durationLabel: "अवधि",
      allergyLabel: "एलर्जी / चल रही दवाइयाँ",
    },
    waiting: {
      sentHeading: "आपकी जानकारी डॉक्टर के पास पहुँच गई है",
      sentBody:
        "डॉक्टर आपके लक्षण देख रहे हैं। कृपया थोड़ी देर प्रतीक्षा करें, दवाइयों की सूची जल्द ही यहाँ दिखेगी।",
      recordedTitle: "दर्ज की गई जानकारी",
      waitNotice: "अनुमानित प्रतीक्षा समय: 2 से 5 मिनट",
      liveSyncActive: "डॉक्टर स्क्रीन से लाइव जुड़ा हुआ है",
      demoLockBtn: "डेमो: डॉक्टर दवाई लॉक करें",
    },
    carePlan: {
      title: "आपकी दवाइयों की योजना",
      versionLabel: "संस्करण",
      amendedTag: "संशोधित",
      speakingChip: "पढ़कर सुना रही है",
      stopBtn: "रोकें",
      listenAllBtn: "सभी दवाइयाँ सुनें",
      listenCardBtn: "सुनें",
      pauseCardBtn: "रोकें",
      shareFamilyBtn: "परिवार के साथ साझा करें",
      deleteDataBtn: "मेरा डेटा मिटाएँ",
      startTeachbackBtn: "दवाइयाँ समझ आईं या नहीं जाँचें",
      deleteModalTitle: "क्या सारी जानकारी हमेशा के लिए मिटा दें?",
      deleteModalBody:
        "आपके लक्षण, आवाज़ की जानकारी और दवाइयों का विवरण इस डिवाइस से तुरंत हटा दिया जाएगा।",
      cancelBtn: "रद्द करें",
      confirmDeleteBtn: "हाँ, डेटा मिटाएँ",
      foodLabels: {
        after: "खाने के बाद",
        before: "खाने से पहले",
        empty: "खाली पेट",
        with: "खाने के साथ",
      },
      slotLabels: {
        M: "सुबह",
        A: "दोपहर",
        N: "रात",
      },
      daysUnit: "दिन",
    },
    teachback: {
      questionHint: "कृपया अपने शब्दों में बताएँ कि यह दवाई कब और कैसे लेनी है।",
      passTitle: "शाबाश! बिल्कुल सही बताया",
      passBody: "आपको इस दवाई का समय और तरीका बिल्कुल सही समझ आ गया है।",
      retryTitle: "कोई बात नहीं, आइए एक बार फिर से सुनते हैं",
      retryBody:
        "दवाई का समय अच्छी तरह याद रखने के लिए नीचे दिए निर्देश फिर से सुनें और बताएँ।",
      retryPromptBtn: "फिर से प्रयास करें",
      nextMedBtn: "अगली दवाई",
      finishBtn: "पूरा हुआ",
      summaryTitle: "बहुत बढ़िया! आपकी जाँच पूरी हो गई",
      summaryPassedBody:
        "आपने सभी दवाइयों की जानकारी सही से दोहराई है। समय पर दवाइयाँ लें और अपना ध्यान रखें।",
    },
    escalation: {
      badgeLabel: "फार्मासिस्ट / डॉक्टर सहायता आवश्यक",
      title: "यह दवाई लेने से पहले कृपया पक्का कर लें",
      body: "कोई बात नहीं — इस दवाई के समय या खुराक को ठीक से समझने के लिए कृपया क्लिनिक को फ़ोन करें या परिवार के सदस्य को यह जानकारी भेजें।",
      callClinicBtn: "क्लिनिक को फ़ोन करें",
      shareWhatsAppBtn: "WhatsApp पर साझा करें",
      clinicPhone: "+912025550199",
    },
    reminders: {
      title: "दवाई के समय का रिमाइंडर",
      subtitle: "समय पर दवाई लेने के लिए अलर्ट चालू करें या कैलेंडर में जोड़ें।",
      scheduleHeading: "दैनिक समय-सारणी",
      enableAlertsBtn: "सूचनाएँ चालू करें",
      alertsEnabledLabel: "सूचनाएँ चालू हैं",
      alertsDeniedLabel: "ब्राउज़र सूचनाएँ बंद हैं",
      alertsUnsupportedLabel: "इस डिवाइस पर सीधी सूचनाएँ उपलब्ध नहीं हैं",
      addCalendarBtn: "कैलेंडर में जोड़ें (.ics)",
    },
    voice: {
      pressToSpeak: "बोलने के लिए दबाएँ",
      listening: "सुन रहे हैं... बोलिए",
      stopDone: "बोलना पूरा हुआ",
      processing: "समझ रहे हैं...",
      cancel: "रद्द करें",
      micUnavailable: "माइक उपलब्ध नहीं है",
      permissionDeniedHint:
        "कृपया ब्राउज़र सेटिंग्स से माइक की अनुमति दें या नीचे टैप करें।",
      unsupportedHint:
        "इस ब्राउज़र पर वॉइस पहचान उपलब्ध नहीं है। कृपया नीचे के विकल्प चुनें।",
      noSpeechHint: "आवाज़ सुनाई नहीं दी। कृपया माइक के पास स्पष्ट बोलें।",
      networkHint: "नेटवर्क में समस्या आई है। फिर प्रयास करें या टैप करें।",
      noisyFallbackNudge:
        "क्या आस-पास ज़्यादा शोर है? आप टैप करके भी चुन सकते हैं।",
    },
    sync: {
      disconnectedMsg: "डॉक्टर सर्वर से संपर्क टूट गया है।",
      retryBtn: "फिर से जोड़ें",
      loadingLabel: "जानकारी जाँची जा रही है...",
    },
  },

  en: {
    topBar: {
      brandTitle: "Vani",
      steps: {
        consent: "Consent",
        intake: "Symptoms",
        carePlan: "Medicines",
        teachback: "Check",
      },
    },
    consent: {
      title: "Before we begin your visit",
      listenBtn: "Listen to consent",
      listeningLabel: "Vani is speaking...",
      stopBtn: "Stop",
      spokenText:
        "Hello. Your voice is used only right now so your doctor can understand your symptoms and help you review your medicines clearly. No voice recordings are stored.",
      privacyHeading: "Your privacy comes first",
      privacyPoints: [
        "Your voice is never permanently recorded or stored.",
        "Your symptoms are shared only with your treating doctor.",
        "You can erase all of your session data in one tap.",
      ],
      agreeBtn: "I agree, continue",
      deletedBanner: "All of your personal session data has been safely deleted.",
    },
    intake: {
      chiefPrompt: "What symptoms or discomfort are you experiencing?",
      q1Prompt: "How many days has this lasted? Do you have a fever?",
      q2Prompt:
        "Do you have any medicine allergies? Are you taking any other tablets right now?",
      tapFallbackTitle: "Prefer tapping instead of speaking?",
      tapFallbackHint: "You can select your answers directly below.",
      confirmTitle: "Review what you shared",
      replayBtn: "Listen again",
      retryBtn: "Speak again",
      confirmBtn: "Looks right, continue",
      submitFallbackBtn: "Send selected details",
      durationLabel: "Duration",
      allergyLabel: "Allergies / current meds",
    },
    waiting: {
      sentHeading: "Your details have reached the doctor",
      sentBody:
        "Your doctor is reviewing your symptoms. Please wait a moment while your prescription is prepared.",
      recordedTitle: "Recorded summary",
      waitNotice: "Typical wait time: 2 to 5 minutes",
      liveSyncActive: "Live sync with doctor station active",
      demoLockBtn: "Demo: Lock doctor prescription",
    },
    carePlan: {
      title: "Your Medicine Plan",
      versionLabel: "Version",
      amendedTag: "Updated",
      speakingChip: "Reading aloud",
      stopBtn: "Stop",
      listenAllBtn: "Listen to all medicines",
      listenCardBtn: "Listen",
      pauseCardBtn: "Pause",
      shareFamilyBtn: "Share with family",
      deleteDataBtn: "Delete my data",
      startTeachbackBtn: "Check my understanding",
      deleteModalTitle: "Delete all session data?",
      deleteModalBody:
        "Your symptoms, voice transcripts, and prescription view will be cleared from this device immediately.",
      cancelBtn: "Cancel",
      confirmDeleteBtn: "Yes, delete data",
      foodLabels: {
        after: "After food",
        before: "Before food",
        empty: "Empty stomach",
        with: "With food",
      },
      slotLabels: {
        M: "Morning",
        A: "Afternoon",
        N: "Night",
      },
      daysUnit: "days",
    },
    teachback: {
      questionHint: "Please explain in your own words when and how to take this medicine.",
      passTitle: "Well done! That is completely right",
      passBody: "You recalled the timing and food instructions accurately.",
      retryTitle: "No worries, let us listen once more",
      retryBody:
        "Listen to the instructions again so the timing stays clear, then try once more.",
      retryPromptBtn: "Try again",
      nextMedBtn: "Next medicine",
      finishBtn: "Finish",
      summaryTitle: "Great job! Your medicine check is complete",
      summaryPassedBody:
        "You confirmed all of your medicines clearly. Take your doses on time and stay well.",
    },
    escalation: {
      badgeLabel: "Pharmacist / Doctor Review Needed",
      title: "Please double-check before taking this medicine",
      body: "It is completely okay to ask for help. Please call the clinic or share this medicine plan with a family member before your next dose.",
      callClinicBtn: "Call clinic",
      shareWhatsAppBtn: "Share on WhatsApp",
      clinicPhone: "+912025550199",
    },
    reminders: {
      title: "Medicine Reminders",
      subtitle: "Turn on dose alerts or add the schedule to your phone calendar.",
      scheduleHeading: "Daily schedule",
      enableAlertsBtn: "Enable alerts",
      alertsEnabledLabel: "Alerts enabled",
      alertsDeniedLabel: "Browser notifications are blocked",
      alertsUnsupportedLabel: "Notifications are not supported on this device",
      addCalendarBtn: "Add to calendar (.ics)",
    },
    voice: {
      pressToSpeak: "Tap to speak",
      listening: "Listening... speak now",
      stopDone: "Done speaking",
      processing: "Understanding...",
      cancel: "Cancel",
      micUnavailable: "Microphone unavailable",
      permissionDeniedHint:
        "Please allow microphone access in browser settings or tap options below.",
      unsupportedHint:
        "Voice recognition is not supported in this browser. Please tap options below.",
      noSpeechHint: "No speech detected. Please speak clearly near the mic.",
      networkHint: "Network issue detected. Try again or tap options below.",
      noisyFallbackNudge:
        "Is it noisy around you? You can also tap the options below.",
    },
    sync: {
      disconnectedMsg: "Connection to the doctor station was interrupted.",
      retryBtn: "Reconnect",
      loadingLabel: "Checking updates...",
    },
  },
};
