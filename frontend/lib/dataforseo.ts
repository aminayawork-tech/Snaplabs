// DataForSEO v3 client (Basic auth with DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD).
export class DfsError extends Error {}

const auth = () => {
  const login = process.env.DATAFORSEO_LOGIN;
  const password = process.env.DATAFORSEO_PASSWORD;
  return login && password ? `Basic ${Buffer.from(`${login}:${password}`).toString("base64")}` : null;
};

export const dfsConfigured = () => Boolean(auth());

function friendly(code: number, message: string): string {
  if (code === 40100 || /auth/i.test(message)) return "DataForSEO rejected the login. Check DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD in Vercel (use the API password from the dashboard, not your account password).";
  if (code === 40200 || /balance|funds|payment/i.test(message)) return "Your DataForSEO balance is empty. Add funds in the DataForSEO dashboard.";
  if (code === 40204 || /subscription|access denied|not activated/i.test(message)) return "This DataForSEO API isn't active on your account. Backlinks needs to be activated separately in the DataForSEO dashboard.";
  return `DataForSEO error ${code}: ${message}`;
}

// Runs one task on a "live" endpoint and returns its result array.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function dfs<T = any>(path: string, task: Record<string, unknown>, ms = 30000): Promise<T[]> {
  const header = auth();
  if (!header) throw new DfsError("DataForSEO isn't connected. Add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel.");
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    // DATAFORSEO_API_URL=https://sandbox.dataforseo.com/v3 returns free sample data for testing.
    const res = await fetch(`${process.env.DATAFORSEO_API_URL || "https://api.dataforseo.com/v3"}/${path}`, {
      method: "POST",
      headers: { Authorization: header, "Content-Type": "application/json" },
      body: JSON.stringify([task]),
      signal: ac.signal,
      cache: "no-store",
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json: any = await res.json().catch(() => ({}));
    if (json.status_code !== 20000) throw new DfsError(friendly(json.status_code ?? res.status, json.status_message ?? res.statusText));
    const t = json.tasks?.[0];
    if (!t || t.status_code !== 20000) throw new DfsError(friendly(t?.status_code ?? 0, t?.status_message ?? "Task failed"));
    return (t.result ?? []) as T[];
  } catch (e) {
    if (e instanceof DfsError) throw e;
    throw new DfsError((e as Error).name === "AbortError" ? "DataForSEO didn't respond in time. Try again." : "Couldn't reach DataForSEO.");
  } finally {
    clearTimeout(timer);
  }
}
