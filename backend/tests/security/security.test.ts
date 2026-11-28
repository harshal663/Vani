import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createTestContext, type TestContext } from '../fixtures/test-harness.js';

describe('VANI Security, Isolation, Privacy & Contract Purity Tests', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.db.close();
    ctx = null;
  });

  it('enforces caregiver read-only token boundaries and revocation', async () => {
    ctx = await createTestContext();
    const doc = await ctx.client.login({
      email: 'dr.kulkarni@vani.demo',
      password: 'VaniDemoPassword!2026',
    });
    const session = await ctx.client.createSession({}, doc.data.accessToken);
    const sid = session.data.sessionId;
    const patToken = session.data.patientAccessToken;

    // Approve patient note & prescription so caregiver can view
    await ctx.client.submitConsent(sid, { accepted: true, consentVersion: 'v1.0-mr-en', spokenOrTouchConfirmed: true }, patToken);
    await ctx.client.patientInterpret(sid, { transcript: 'मला ताप आहे.' }, patToken);
    await ctx.client.patientApprove(sid, { expectedDraftRevision: 1 }, patToken);
    await ctx.client.doctorParse(
      sid,
      { text: 'Tab Paracetamol 500mg 1-0-1 after food 5 days', source: 'manual_input', saveDraft: true },
      doc.data.accessToken
    );
    await ctx.client.doctorApprove(
      sid,
      { expectedDraftRevision: 1, acknowledgedWarningIds: [], triggerSource: 'explicit_ui_click' },
      doc.data.accessToken
    );

    const share = await ctx.client.createShareToken(sid, { scope: 'caregiver_readonly', expiresInHours: 12 }, doc.data.accessToken);
    const caregiverToken = share.data.shareToken;

    // Caregiver CAN read approved prescription and teachback progress
    const rx = await ctx.client.getPrescription(sid, caregiverToken);
    expect(rx.data.versionNumber).toBe(1);
    const prog = await ctx.client.agentGetProgress(sid, caregiverToken);
    expect(prog.success).toBe(true);

    // Caregiver CANNOT modify prescriptions or submit patient quiz answers
    await expect(
      ctx.client.doctorImprove(
        sid,
        { expectedDraftRevision: 1, operation: { type: 'REPLACE_DRAFT', text: 'Tab Cetirizine 10mg' } },
        caregiverToken
      )
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    await expect(ctx.client.agentStart(sid, {}, caregiverToken)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });

    await expect(
      ctx.client.agentAnswer(
        sid,
        { questionId: 'any', inputMode: 'touch', touchValue: '1:tablet' },
        caregiverToken
      )
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    // Revoking share token immediately invalidates caregiver access
    await ctx.client.revokeShareToken(share.data.shareId, doc.data.accessToken);
    await expect(ctx.client.getPrescription(sid, caregiverToken)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
  });

  it('enforces logout token revocation, strict CORS allowlist, body limits, and rate limits', async () => {
    ctx = await createTestContext(
      { RATE_LIMIT_MAX_REQUESTS: '3', RATE_LIMIT_WINDOW_SECONDS: '60' },
      { maxBodyBytes: 512, disableRateLimit: false }
    );

    // Allowed CORS origin gets exact origin echo (never '*')
    const allowedCors = await ctx.fetchApp('/api/v1/health', {
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(allowedCors.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');

    // Disallowed CORS preflight rejected with 403
    const badCors = await ctx.fetchApp('/api/v1/health', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.attacker.example' },
    });
    expect(badCors.status).toBe(403);
    expect(badCors.headers.get('access-control-allow-origin')).toBeNull();

    // Oversized body rejected with 413 (request #2 to rate limiter)
    const hugeResp = await ctx.fetchApp('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '9999' },
      body: JSON.stringify({ email: 'a@b.com', password: 'x'.repeat(600) }),
    });
    expect(hugeResp.status).toBe(413);

    // Request #3 succeeds within limit of 3
    const thirdOk = await ctx.fetchApp('/api/v1/health');
    expect(thirdOk.status).toBe(200);

    // Request #4 triggers rate limit (429)
    const limited = await ctx.fetchApp('/api/v1/health');
    expect(limited.status).toBe(429);
    const limitedBody = (await limited.json()) as { error: { code: string } };
    expect(limitedBody.error.code).toBe('RATE_LIMIT_EXCEEDED');
  });

  it('revokes doctor session on logout, protects against cross-session patient token abuse, redacts audit logs, and supports hard session deletion', async () => {
    ctx = await createTestContext();
    const doc = await ctx.client.login({
      email: 'dr.kulkarni@vani.demo',
      password: 'VaniDemoPassword!2026',
    });
    const s1 = await ctx.client.createSession({}, doc.data.accessToken);
    const s2 = await ctx.client.createSession({}, doc.data.accessToken);

    // Patient 1 cannot read Patient 2's session
    await expect(ctx.client.getSession(s2.data.sessionId, s1.data.patientAccessToken)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });

    // Audit table never stores plaintext tokens or medical transcripts
    await ctx.client.submitConsent(
      s1.data.sessionId,
      { accepted: true, consentVersion: 'v1.0-mr-en', spokenOrTouchConfirmed: true },
      s1.data.patientAccessToken
    );
    await ctx.client.patientInterpret(
      s1.data.sessionId,
      { transcript: 'गुप्त_रुग्ण_लक्षण_मजकूर ताप आहे' },
      s1.data.patientAccessToken
    );

    const audits = ctx.db.raw.prepare('SELECT metadata_json FROM audit').all() as Array<{
      metadata_json: string;
    }>;
    const allAuditText = audits.map((a) => a.metadata_json).join('\n');
    expect(allAuditText).not.toContain('गुप्त_रुग्ण_लक्षण_मजकूर');
    expect(allAuditText).not.toContain(doc.data.accessToken);
    expect(allAuditText).not.toContain(s1.data.patientAccessToken);

    // Hard session deletion cascades cleanly
    await ctx.client.deleteSession(s1.data.sessionId, doc.data.accessToken);
    await expect(ctx.client.getSession(s1.data.sessionId, doc.data.accessToken)).rejects.toMatchObject({
      status: 404,
      code: 'INVALID_SESSION',
    });

    // Doctor logout immediately revokes token
    await ctx.client.logout(doc.data.accessToken);
    await expect(ctx.client.getDashboard(doc.data.accessToken)).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
    });
  });

  it('verifies browser-compatible packages contain zero Worker, Node, or server-secret imports', () => {
    const out = execFileSync('node', [resolve(process.cwd(), 'scripts/verify-contracts.mjs')], {
      encoding: 'utf8',
    });
    expect(out).toContain('0 Worker/Node/secret imports');
  });
});
