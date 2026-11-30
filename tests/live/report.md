# Meta Muse Live Evaluation Report

- **Endpoint**: `https://api.meta.ai/v1/asr/transcribe`
- **STT_LANGUAGES**: `Marathi,Hindi,English`
- **L1 /v1/health**: SKIP (API server not reachable at http://127.0.0.1:8787 (fetch failed))
- **Samples Evaluated**: 15
- **Latency (p50 / p95)**: 2920 ms / 3955 ms
- **Median Normalized CER**: 0.077 (threshold <= 0.15)
- **Budget Usage (`stt_seconds`)**: 130.92s / 900s
- **Recommendation**: **GO (median CER <= 0.15)**

## L2 Conformance Probes
- **L2 16kHz mono PCM16**: FAIL (STT_UPSTREAM_ERROR 502)
- **L2 24kHz mono PCM16**: FAIL (STT_UPSTREAM_ERROR 502)
- **L2 8-bit PCM rejection**: local=REJECTED (STT_BAD_AUDIO:bit_depth), upstream=HTTP 400 (840 ms)
- **L2 languageBias + keywords acceptance**: valid=HTTP 200 (1160 ms), unrecognized_language=HTTP 200 (1386 ms)

## Sample Results
| File | Origin | Bucket | Latency / Status | Detected Language | Normalized CER | Transcript |
| --- | --- | --- | --- | --- | --- | --- |
| synth-mr-01.wav | synthetic | marathi_plain | 3955 ms | null | 0.000 | मला दोन दिवसांपासून ताप आणि डोकेदुखी आहे खोकला नाही. |
| synth-mr-02.wav | synthetic | marathi_plain | 2881 ms | null | 0.000 | मला तीन दिवसांपासून सर्दी आणि घसा दुखतोय. उलटी नाही. |
| synth-mr-urgent.wav | synthetic | urgent_red_flag | 2946 ms | null | 0.000 | मला कालपासून छातीत दुखत आहे, आणि श्वास घ्यायला त्रास होतो आहे. |
| synth-mix-01.wav | synthetic | marathi_drug_names | 2920 ms | null | 0.383 | मला तीन दिवसांपासून ताप आहे. मी क्रोसिन सहाशे पन्नास घेतली आणि मला अमॉक्सिसिलिनची ॲलर्जी आहे. |
| synth-mix-02.wav | synthetic | marathi_drug_names | 3827 ms | null | 0.529 | सकाई मेटफॉर्मिन पाचशे आणि स्टॅमलो पाच घेतो. आज चक्कर नाही. |
| synth-mix-03.wav | synthetic | marathi_drug_names | 3277 ms | null | 0.394 | मला पाच दिवसांपासून खोकला आहे, डोलू सहाशे पन्नास घेतली पण अझथ्रोमयसन नाही घेतली. |
| synth-mix-04.wav | synthetic | marathi_hindi_mix | 2862 ms | null | 0.150 | मला चार दिवसांपासून जुलाबाने कमजोरी आहे. सकाळपासून ओआरएस घेतोय. |
| synth-hi-01.wav | synthetic | hindi_plain | 2990 ms | null | 0.000 | मुझे तीन दिन से बुखार और सिरदर्द है, खांसी नहीं है. |
| synth-hi-02.wav | synthetic | hindi_plain | 3269 ms | null | 0.344 | सुबह मैंने पारासिटामॉल 500 ली है मुझे पेनिसिलिन से एलर्जी है |
| synth-en-01.wav | synthetic | english_plain | 2618 ms | null | 0.000 | I have had fever and headache for four days. No cough. |
| synth-en-02.wav | synthetic | english_plain | 3140 ms | null | 0.138 | I took Cetirizine 10 milligrams yesterday and I'm allergic to penicillin. |
| synth-tb-mr-01.wav | synthetic | teachback_voice | 1780 ms | null | 0.077 | सकळ आणि रात्री जेवणानंतर. |
| synth-tb-mr-02.wav | synthetic | teachback_voice | 1638 ms | null | 0.067 | सकाळी जवणानंतर |
| synth-tb-hi-01.wav | synthetic | teachback_voice | 2465 ms | null | 0.000 | सुबह और रात को खाने के बाद। |
| synth-tb-en-01.wav | synthetic | teachback_voice | 1827 ms | null | 0.893 | मॉर्निंग अँड नाइट आफ्टर फूड.. |
