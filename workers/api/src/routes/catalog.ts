// purpose: Drug dictionary and multi-language template library catalog routes backed by isolate Map + CONFIG_KV read-through cache with ETag/304.
import { Hono } from 'hono';
import { DICTIONARY_VERSION, DRUG_DICTIONARY } from '@vani/parser';
import {
  DictionaryResponseSchema,
  LangCodeSchema,
  TemplateLibrarySchema,
  type DictionaryResponse,
  type DrugEntry,
  type LangCode,
  type TemplateLibrary,
} from '@vani/schema';
import { getTemplateLibrary, TEMPLATE_VERSION } from '@vani/templates';
import type { AppEnv, Env } from '../middleware/context.js';
import { ApiError } from '../middleware/error.js';

const dictCache = new Map<string, DictionaryResponse>();
const templateCache = new Map<string, TemplateLibrary>();

const CACHE_CONTROL_HEADER = 'public, max-age=300';

export function clearCatalogCache(): void {
  dictCache.clear();
  templateCache.clear();
}

async function kvGetText(env: Env | undefined, key: string): Promise<string | null> {
  const kv = env?.CONFIG_KV;
  if (!kv || typeof kv.get !== 'function') return null;
  const val = await kv.get(key);
  return typeof val === 'string' && val.length > 0 ? val : null;
}

async function kvPutText(env: Env | undefined, key: string, value: string): Promise<void> {
  const kv = env?.CONFIG_KV;
  if (!kv || typeof kv.put !== 'function') return;
  await kv.put(key, value);
}

export async function resolveCurrentDictionaryVersion(env: Env | undefined): Promise<string> {
  const fromKv = await kvGetText(env, 'cfg:dict:version');
  if (fromKv) return fromKv.trim();
  return env?.DICTIONARY_VERSION?.trim() || DICTIONARY_VERSION;
}

export async function resolveCurrentTemplateVersion(env: Env | undefined, lang: string = 'mr-IN'): Promise<string> {
  const fromKv = await kvGetText(env, `cfg:tpl:${lang}:version`);
  if (fromKv) return fromKv.trim();
  const parsedLang = LangCodeSchema.safeParse(lang);
  if (parsedLang.success && parsedLang.data !== 'mr-IN') {
    return getTemplateLibrary(parsedLang.data).version;
  }
  return env?.TEMPLATE_VERSION?.trim() || TEMPLATE_VERSION;
}

export async function getDictionaryPayload(env: Env | undefined, version: string): Promise<DictionaryResponse | null> {
  const cached = dictCache.get(version);
  if (cached) {
    return cached;
  }

  const rawFromKv = await kvGetText(env, `dict:${version}`);
  if (rawFromKv) {
    try {
      const parsed = DictionaryResponseSchema.safeParse(JSON.parse(rawFromKv));
      if (parsed.success) {
        dictCache.set(version, parsed.data);
        return parsed.data;
      }
    } catch {
      // Ignore corrupt KV payload and fall back if version matches bundled dictionary.
    }
  }

  if (version === DICTIONARY_VERSION) {
    const payload: DictionaryResponse = {
      version: DICTIONARY_VERSION,
      drugs: [...DRUG_DICTIONARY] as DrugEntry[],
    };
    dictCache.set(version, payload);
    await kvPutText(env, `dict:${version}`, JSON.stringify(payload));
    return payload;
  }

  return null;
}

export async function getTemplatePayload(
  env: Env | undefined,
  lang: string,
  version: string
): Promise<TemplateLibrary | null> {
  const cacheKey = `${lang}:${version}`;
  const cached = templateCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const rawFromKv = await kvGetText(env, `tpl:${lang}:${version}`);
  if (rawFromKv) {
    try {
      const parsed = TemplateLibrarySchema.safeParse(JSON.parse(rawFromKv));
      if (parsed.success) {
        templateCache.set(cacheKey, parsed.data);
        return parsed.data;
      }
    } catch {
      // Ignore corrupt KV payload and fall back if version matches bundled templates.
    }
  }

  const parsedLang = LangCodeSchema.safeParse(lang);
  if (parsedLang.success) {
    const bundled = getTemplateLibrary(parsedLang.data as LangCode);
    if (version === bundled.version) {
      templateCache.set(cacheKey, bundled);
      await kvPutText(env, `tpl:${lang}:${version}`, JSON.stringify(bundled));
      return bundled;
    }
  }

  return null;
}

function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(',')
    .map((part) => part.trim().replace(/^W\//i, ''))
    .some((tag) => tag === etag || tag === '*');
}

export const catalogRoutes = new Hono<AppEnv>();

catalogRoutes.get('/dictionary', async (c) => {
  const requestedVersion = c.req.query('version')?.trim();
  const version = requestedVersion || (await resolveCurrentDictionaryVersion(c.env));
  const payload = await getDictionaryPayload(c.env, version);
  if (!payload) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Dictionary Version Not Found',
      detail: `Dictionary version "${version}" was not found.`,
    });
  }

  const etag = `"${payload.version}"`;
  if (etagMatches(c.req.header('If-None-Match'), etag)) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': CACHE_CONTROL_HEADER,
      },
    });
  }

  return c.json(payload, 200, {
    ETag: etag,
    'Cache-Control': CACHE_CONTROL_HEADER,
  });
});

catalogRoutes.get('/templates/:lang', async (c) => {
  const parsedLang = LangCodeSchema.safeParse(c.req.param('lang'));
  if (!parsedLang.success) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Template Language Not Found',
      detail: `Template library for language "${c.req.param('lang')}" was not found.`,
    });
  }
  const lang = parsedLang.data;

  const requestedVersion = c.req.query('version')?.trim();
  const version = requestedVersion || (await resolveCurrentTemplateVersion(c.env, lang));
  const payload = await getTemplatePayload(c.env, lang, version);
  if (!payload) {
    throw new ApiError({
      code: 'NOT_FOUND',
      title: 'Template Version Not Found',
      detail: `Template version "${version}" for "${lang}" was not found.`,
    });
  }

  const etag = `"${payload.version}"`;
  if (etagMatches(c.req.header('If-None-Match'), etag)) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: etag,
        'Cache-Control': CACHE_CONTROL_HEADER,
      },
    });
  }

  return c.json(payload, 200, {
    ETag: etag,
    'Cache-Control': CACHE_CONTROL_HEADER,
  });
});
