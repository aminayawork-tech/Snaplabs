// Firecrawl v2 (the v0/v1 APIs are being retired; v0 already answers 410 Gone).
import Firecrawl, { SdkError } from "@mendable/firecrawl-js";

const client = () => new Firecrawl({ apiKey: process.env.FIRECRAWL_API_KEY ?? "" });

export function firecrawlError(e: unknown): string {
  const status = e instanceof SdkError ? e.status : undefined;
  const msg = e instanceof Error ? e.message : String(e);
  if (status === 401 || /unauthori[sz]ed|invalid token|api key/i.test(msg)) return "Firecrawl rejected the API key. Check FIRECRAWL_API_KEY in Vercel.";
  if (status === 402 || /payment|credits|insufficient/i.test(msg)) return "Your Firecrawl credits are used up. Top up or upgrade your plan at firecrawl.dev.";
  if (status === 429 || /rate limit/i.test(msg)) return "Firecrawl is rate-limiting requests. Wait a minute and try again.";
  if (status === 408 || /timed? ?out|timeout/i.test(msg)) return "The site took too long to load. Try again, or turn off Deep Crawl.";
  if (status === 403 || /blocked|not allowed|unsupported/i.test(msg)) return "That site blocks automated reading, so it can't be scraped.";
  if (status === 410) return "Firecrawl says this API version is no longer available. The app needs updating; please report this.";
  return `Couldn't read the site: ${msg.slice(0, 200)}`;
}

export async function scrapeMarkdown(url: string): Promise<string> {
  const doc = await client().scrape(url, { formats: ["markdown"], onlyMainContent: true });
  return doc.markdown ?? "";
}

// Crawls up to `limit` pages and waits for the job (timeout in seconds).
export async function crawlMarkdown(url: string, limit: number, timeoutSeconds: number): Promise<{ markdown: string; pages: number }> {
  const job = await client().crawl(url, {
    limit,
    scrapeOptions: { formats: ["markdown"], onlyMainContent: true },
    pollInterval: 2,
    timeout: timeoutSeconds,
  });
  const pages = (job.data ?? []).filter((d) => d.markdown);
  return { markdown: pages.map((d) => d.markdown).join("\n\n"), pages: pages.length };
}
