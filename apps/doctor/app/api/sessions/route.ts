import { corsOptionsResponse, jsonWithCors } from '@/lib/cors';
import { getAllSessionSummaries } from '@/lib/sessionBridge';

export async function OPTIONS(request: Request) {
  return corsOptionsResponse(request);
}

export async function GET(request: Request) {
  const sessions = getAllSessionSummaries();
  return jsonWithCors({ sessions }, { status: 200 }, request);
}
