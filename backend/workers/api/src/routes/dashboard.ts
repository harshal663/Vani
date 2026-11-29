// purpose: Clinic dashboard metrics and CSV export route backed by D1 aggregate queries.
import { Hono } from 'hono';
import { requireAuth } from '../middleware/auth.js';
import type { AppEnv } from '../middleware/context.js';
import { ApiError } from '../middleware/error.js';
import { getRepo } from './utils.js';

export const dashboardRoutes = new Hono<AppEnv>();

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

dashboardRoutes.get('/dashboard', requireAuth(['doctor']), async (c) => {
  const format = c.req.query('format') ?? 'json';
  if (format !== 'json' && format !== 'csv') {
    throw new ApiError({
      code: 'VALIDATION_ERROR',
      title: 'Invalid Format',
      detail: 'Query parameter format must be json or csv.',
    });
  }

  const auth = c.get('auth');
  if (!auth || auth.role !== 'doctor') {
    throw new ApiError({
      code: 'FORBIDDEN',
      title: 'Forbidden',
      detail: 'Doctor authentication is required.',
    });
  }

  const repo = getRepo(c.env);
  const stats = await repo.getDashboardStats(auth.clinicId);

  if (format === 'csv') {
    const header = 'sessionId,patientLabel,status,rxVersion,flaggedCount,intakeBadge,urgentFlagCount,createdAt';
    const rows = stats.sessions.map((row) =>
      [
        row.sessionId,
        row.patientLabel,
        row.status,
        row.rxVersion,
        row.flaggedCount,
        row.intakeBadge ?? '',
        row.urgentFlagCount ?? 0,
        row.createdAt,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    return new Response([header, ...rows].join('\n'), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
      },
    });
  }

  return c.json(stats, 200);
});
