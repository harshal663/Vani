import { currentMonthKey, VaniError } from '@vani/shared';
import type { QuotaBucketStatus, UsageReport } from '@vani/schema';
import type { RuntimeConfig } from '../config/env.js';
import type { VaniRepository } from '../repositories/db.js';

export type QuotaServiceName = 'stt' | 'tts' | 'translation';

export class QuotaService {
  constructor(
    private readonly repo: VaniRepository,
    private readonly config: RuntimeConfig
  ) {}

  private getLimitForService(service: QuotaServiceName): { limit: number; unitLabel: 'billable_seconds' | 'characters'; liveEnabled: boolean } {
    switch (service) {
      case 'stt':
        return {
          limit: this.config.quotaSttMonthlySeconds,
          unitLabel: 'billable_seconds',
          liveEnabled: this.config.enableLiveStt,
        };
      case 'tts':
        return {
          limit: this.config.quotaTtsMonthlyChars,
          unitLabel: 'characters',
          liveEnabled: this.config.enableLiveTts,
        };
      case 'translation':
        return {
          limit: this.config.quotaTranslationMonthlyChars,
          unitLabel: 'characters',
          liveEnabled: this.config.enableLiveTranslation,
        };
    }
  }

  /**
   * Atomically reserves monthly usage units BEFORE invoking external Google APIs.
   * Accounts for provider billing units, retries, and concurrency via SQL atomic compare-and-increment.
   * Throws FREE_QUOTA_EXHAUSTED (429) if the reservation would exceed configured free-tier caps.
   */
  async reserveOrThrow(service: QuotaServiceName, units: number): Promise<void> {
    if (units <= 0) return;
    const monthKey = currentMonthKey();
    const meta = this.getLimitForService(service);
    await this.repo.ensureUsageBucket(monthKey, service, meta.limit, meta.unitLabel);

    const reserved = await this.repo.reserveQuotaAtomic(monthKey, service, units);
    if (!reserved) {
      throw new VaniError({
        code: 'FREE_QUOTA_EXHAUSTED',
        status: 429,
        message: `Monthly free-tier internal quota exhausted for ${service.toUpperCase()}. Activate explicit fallback mode (browser speech, touch input, or text-only playback).`,
        retryable: false,
        details: [
          {
            field: 'service',
            code: 'FREE_QUOTA_EXHAUSTED',
            message: `Requested ${units} ${meta.unitLabel} exceeds remaining monthly limit (${meta.limit} ${meta.unitLabel}).`,
          },
        ],
      });
    }
  }

  /**
   * Non-throwing variant for graceful degradation (e.g., translation unavailable or text-only audio fallback).
   */
  async tryReserve(service: QuotaServiceName, units: number): Promise<boolean> {
    if (units <= 0) return true;
    const monthKey = currentMonthKey();
    const meta = this.getLimitForService(service);
    await this.repo.ensureUsageBucket(monthKey, service, meta.limit, meta.unitLabel);
    return this.repo.reserveQuotaAtomic(monthKey, service, units);
  }

  async getUsageReport(): Promise<UsageReport> {
    const monthKey = currentMonthKey();
    const services: QuotaServiceName[] = ['stt', 'tts', 'translation'];

    for (const s of services) {
      const meta = this.getLimitForService(s);
      await this.repo.ensureUsageBucket(monthKey, s, meta.limit, meta.unitLabel);
    }

    const rows = await this.repo.listUsageForMonth(monthKey);
    const buckets: QuotaBucketStatus[] = services.map((s) => {
      const meta = this.getLimitForService(s);
      const row = rows.find((r) => r.service === s);
      const used = row?.used_units ?? 0;
      const limit = row?.limit_units ?? meta.limit;
      const remaining = Math.max(0, limit - used);
      return {
        service: s,
        monthKey,
        usedUnits: used,
        limitUnits: limit,
        remainingUnits: remaining,
        unitLabel: meta.unitLabel,
        liveEnabled: meta.liveEnabled,
        exhausted: remaining === 0,
      };
    });

    const zeroCostPolicyActive =
      !this.config.enableLiveStt && !this.config.enableLiveTts && !this.config.enableLiveTranslation;

    return {
      monthKey,
      zeroCostPolicyActive,
      billingProtectionNote:
        'Hard server-side atomic quota reservation enforces internal caps prior to external API calls. Budget alerts alone do not prevent billing; metered APIs remain disabled by default.',
      buckets,
    };
  }
}
