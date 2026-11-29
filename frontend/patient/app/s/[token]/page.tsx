// purpose: Dynamic patient session route /s/[token] forwarding session token and sessionId to App.
import App from "../../../src/App.tsx";

interface SessionTokenPageProps {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ sessionId?: string; sid?: string; s?: string }>;
}

export default async function SessionTokenPage({
  params,
  searchParams,
}: SessionTokenPageProps) {
  const { token } = await params;
  const query = await searchParams;
  const sessionId = query.sessionId || query.sid || query.s;

  return (
    <App
      initialToken={token}
      initialSessionId={sessionId}
      isTokenRoute
    />
  );
}
