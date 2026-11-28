// Pure frontend-compatible exports — NO Worker-only bindings, NO Node-only modules, NO server secrets.
export * from '@vani/schema';
export { parsePrescription, revalidatePrescriptionDraftItems } from '@vani/parser';
export {
  WisprFlowTextareaSource,
  ManualDictationSource,
  detectVoiceApprovalCommand,
  type DictationSource,
  type DictationSourceKind,
  type DictationTextEvent,
  type DictationListener,
  type FocusableTextTarget,
} from '@vani/dictation';
export {
  SYNTHETIC_MEDICINE_DICTIONARY,
  getDictionaryVersion,
  lookupExactMedicine,
  suggestMedicines,
} from '@vani/dictionary';
export { STRUCTURAL_SAFETY_DISCLAIMER, validatePrescriptionItems } from '@vani/safety';

export { VaniApiClient, VaniApiClientError, type VaniClientConfig } from './client.js';
export { VaniSessionRealtimeClient, type RealtimeClientOptions } from './realtime.js';
export { SYNTHETIC_INTEGRATION_FIXTURES } from './fixtures.js';
export {
  convertAudioBlobToPcmWav,
  encodeFloat32ToPcmWav,
  mixToMono,
  resampleMonoPcm,
  uint8ArrayToBase64,
  type EncodedWavAudio,
  type MuseTargetSampleRate,
} from './wav-encoder.js';
export {
  VoiceConversationController,
  type VoiceOrchestratorSnapshot,
  type VoiceStateListener,
} from './voice-orchestrator.js';
