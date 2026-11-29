// purpose: Pure gating helpers ensuring standalone demo controls never expose mock Rx or stage jumps on live/token sessions.

export function hasSessionQueryParam(search: string, pathname = ""): boolean {
  if (/^\/s\/[^/?#]+/.test(pathname)) return true;
  const query = new URLSearchParams(search);
  return Boolean(
    query.get("s")?.trim() ||
      query.get("token")?.trim() ||
      query.get("sessionId")?.trim() ||
      query.get("sid")?.trim() ||
      query.get("sync") === "1"
  );
}

export function isStandaloneDemoMode(params: {
  liveSync: boolean;
  isTokenRoute: boolean;
  hasSessionQuery?: boolean;
}): boolean {
  return !params.liveSync && !params.isTokenRoute && !params.hasSessionQuery;
}

export function shouldShowDemoLockButton(params: {
  liveSync: boolean;
  isTokenRoute: boolean;
  hasSessionQuery?: boolean;
  hasHandler: boolean;
}): boolean {
  return isStandaloneDemoMode(params) && params.hasHandler;
}
