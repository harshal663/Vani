export const API_PREFIX = '/api/v1' as const;

export const API_ENDPOINTS = {
  health: `${API_PREFIX}/health`,
  auth: {
    login: `${API_PREFIX}/auth/login`,
    logout: `${API_PREFIX}/auth/logout`,
  },
  sessions: {
    create: `${API_PREFIX}/sessions`,
    get: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}`,
    consent: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/consent`,
    ws: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/ws`,
    delete: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}`,
    share: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/share`,
  },
  patient: {
    transcribe: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/patient/transcribe`,
    interpret: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/patient/interpret`,
    draft: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/patient/draft`,
    listen: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/patient/listen`,
    improve: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/patient/improve`,
    approve: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/patient/approve`,
  },
  doctor: {
    patientBrief: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/doctor/patient-brief`,
    parse: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/doctor/parse`,
    draft: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/doctor/draft`,
    improve: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/doctor/improve`,
    approve: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/doctor/approve`,
  },
  prescription: {
    get: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/prescription`,
    audio: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/prescription/audio`,
    history: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/prescription/history`,
  },
  agent: {
    start: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/agent/start`,
    question: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/agent/question`,
    answer: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/agent/answer`,
    replay: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/agent/replay`,
    progress: (sessionId: string) => `${API_PREFIX}/sessions/${encodeURIComponent(sessionId)}/agent/progress`,
  },
  supporting: {
    dashboard: `${API_PREFIX}/dashboard`,
    dashboardExport: `${API_PREFIX}/dashboard/export`,
    usage: `${API_PREFIX}/usage`,
    revokeShare: (shareId: string) => `${API_PREFIX}/share/${encodeURIComponent(shareId)}`,
  },
} as const;
