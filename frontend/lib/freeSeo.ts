// Free keyword research sources: Google Autocomplete (no key), Serper.dev (free tier) for Google results
// and People Also Ask, Open PageRank (free key) for domain authority, Google Trends for the seed trend.

const QUESTION_WORDS = ["how", "what", "why", "when", "where", "which", "who", "can", "is", "are", "does", "should", "will"];
const MODIFIERS = ["for", "vs", "near", "without", "with", "to", "and", "or", "like", "best", "cost", "online", "free", "jobs", "salary", "requirements", "near me"];

async function suggest(q: string, country: string, language: string): Promise<string[]> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 4000);
  try {
    const res = await fetch(
      `https://suggestqueries.google.com/complete/search?client=firefox&hl=${language}&gl=${country.toLowerCase()}&q=${encodeURIComponent(q)}`,
      { signal: ac.signal, cache: "no-store" }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as [string, string[]];
    return data[1] ?? [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export interface FreeIdea { keyword: string; popularity: number }

// Expands the seed through ~60 autocomplete variations. Popularity rewards ideas Google suggests often and early.
export async function autocompleteIdeas(seed: string, country: string, language: string): Promise<FreeIdea[]> {
  const queries = [
    seed,
    ...[..."abcdefghijklmnopqrstuvwxyz"].map((c) => `${seed} ${c}`),
    ...QUESTION_WORDS.map((w) => `${w} ${seed}`),
    ...MODIFIERS.map((m) => `${seed} ${m}`),
    `best ${seed}`,
  ];
  const scores = new Map<string, number>();
  for (let i = 0; i < queries.length; i += 12) {
    const batch = await Promise.all(queries.slice(i, i + 12).map((q) => suggest(q, country, language)));
    for (const list of batch) {
      list.forEach((s, pos) => {
        const k = s.trim().toLowerCase();
        if (k && k !== seed) scores.set(k, (scores.get(k) ?? 0) + (10 - Math.min(pos, 9)));
      });
    }
  }
  const max = Math.max(1, ...scores.values());
  return [...scores.entries()]
    .map(([keyword, s]) => ({ keyword, popularity: Math.max(1, Math.round((s / max) * 100)) }))
    .sort((a, b) => b.popularity - a.popularity);
}

export const isQuestion = (k: string) => QUESTION_WORDS.some((w) => k.startsWith(`${w} `)) || k.endsWith("?");

export function guessIntent(k: string): string {
  if (isQuestion(k) || /\b(guide|tips|ideas|examples|meaning|definition|tutorial)\b/.test(k)) return "informational";
  if (/\b(buy|price|pricing|cost|cheap|deal|discount|coupon|order|hire|near me|for sale)\b/.test(k)) return "transactional";
  if (/\b(best|top|vs|review|reviews|compare|comparison|alternative|alternatives)\b/.test(k)) return "commercial";
  return "informational";
}

export interface SerperResult {
  serp: { position: number; title: string; url: string; domain: string; description: string }[];
  paa: { question: string; answer: string; url: string }[];
  related: string[];
}

export async function serperSearch(q: string, country: string, language: string): Promise<SerperResult | null> {
  const key = process.env.SERPER_API_KEY;
  if (!key) return null;
  const res = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: { "X-API-KEY": key, "Content-Type": "application/json" },
    body: JSON.stringify({ q, gl: country.toLowerCase(), hl: language, num: 10 }),
    cache: "no-store",
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? "Serper rejected the API key. Check SERPER_API_KEY in Vercel." : data.message ?? `Serper error ${res.status}`);
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    serp: (data.organic ?? []).map((o: any, i: number) => {
      let domain = "";
      try { domain = new URL(o.link).hostname; } catch { /* keep empty */ }
      return { position: o.position ?? i + 1, title: o.title ?? "", url: o.link ?? "", domain, description: o.snippet ?? "" };
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    paa: (data.peopleAlsoAsk ?? []).map((p: any) => ({ question: p.question ?? "", answer: p.snippet ?? "", url: p.link ?? "" })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    related: (data.relatedSearches ?? []).map((r: any) => r.query).filter(Boolean),
  };
}

export interface DomainAuthority { domain: string; authority: number | null; globalRank: number | null }

// Open PageRank (now run by Keywords Everywhere) scores domains 0-10; returned here on a 0-100 scale.
// Free keys are locked to one IPv4 address, so they only work from a fixed-IP server; Vercel needs a paid plan.
export async function domainAuthority(domains: string[]): Promise<DomainAuthority[] | null> {
  const key = process.env.OPENPAGERANK_API_KEY;
  if (!key || !domains.length) return null;
  const res = await fetch("https://openpagerank.keywordseverywhere.com/v1/domains/bulk", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ domains: domains.map((d) => d.replace(/^www\./, "")).slice(0, 100) }),
    cache: "no-store",
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const type = data?.error?.type ?? "";
    if (type === "address_error" || res.status === 403) throw new Error("Open PageRank free keys only work from one fixed IP address, and Vercel's addresses change. It needs a paid Open PageRank plan; using the built-in estimate instead.");
    if (res.status === 401) throw new Error("Open PageRank rejected the API key. Check OPENPAGERANK_API_KEY in Vercel.");
    throw new Error(data?.error?.message ?? `Open PageRank error ${res.status}`);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data.results ?? []).map((r: any) => ({
    domain: r.domain,
    authority: r.found && typeof r.open_page_rank === "number" ? Math.round(r.open_page_rank * 10) : null,
    globalRank: r.rank ?? null,
  }));
}

// Keyless fallback: rough authority by the kind of site. Big brands and .gov/.edu are hard to outrank;
// forums ranking usually signal a content gap; small sites are the easiest to beat.
const BIG_SITES = new Set([
  "wikipedia.org", "youtube.com", "amazon.com", "facebook.com", "linkedin.com", "instagram.com", "tiktok.com", "x.com", "twitter.com",
  "indeed.com", "glassdoor.com", "ziprecruiter.com", "nytimes.com", "forbes.com", "cnn.com", "bbc.com", "bbc.co.uk", "theguardian.com",
  "webmd.com", "healthline.com", "mayoclinic.org", "clevelandclinic.org", "medicalnewstoday.com", "verywellhealth.com", "hopkinsmedicine.org",
  "usnews.com", "investopedia.com", "nerdwallet.com", "hubspot.com", "apple.com", "microsoft.com", "google.com", "yelp.com",
  "tripadvisor.com", "walmart.com", "target.com", "etsy.com", "ebay.com", "pinterest.com", "coursera.org", "britannica.com", "merriam-webster.com",
]);
const FORUMS = new Set(["reddit.com", "quora.com", "medium.com", "answers.com", "stackexchange.com", "allnurses.com"]);

export function heuristicAuthority(domain: string): number {
  const d = domain.replace(/^www\./, "").toLowerCase();
  const root = d.split(".").slice(-2).join(".");
  if (BIG_SITES.has(d) || BIG_SITES.has(root)) return 90;
  if (/\.(gov|edu)(\.[a-z]{2})?$/.test(d)) return 80;
  if (FORUMS.has(root)) return 45;
  return 30;
}

// Difficulty estimate: authority of the domains in the top 10, weighting the top positions more.
export function estimateDifficulty(serpDomains: string[], authority: DomainAuthority[]): number | null {
  const byDomain = new Map(authority.map((a) => [a.domain, a.authority]));
  let total = 0, weights = 0;
  serpDomains.slice(0, 10).forEach((d, i) => {
    const a = byDomain.get(d.replace(/^www\./, ""));
    if (a === null || a === undefined) return;
    const w = 1 / (1 + i * 0.25);
    total += a * w;
    weights += w;
  });
  return weights ? Math.round(total / weights) : null;
}

// Last 12 months of Google Trends interest (0-100), averaged per month.
export async function seedTrend(seed: string, country: string): Promise<number[]> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const gt = require("google-trends-api");
    const startTime = new Date();
    startTime.setFullYear(startTime.getFullYear() - 1);
    const raw = await Promise.race([
      gt.interestOverTime({ keyword: seed, startTime, geo: country }),
      new Promise<string>((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000)),
    ]);
    const points: { time: string; value: number[] }[] = JSON.parse(raw as string).default?.timelineData ?? [];
    const months = new Map<string, number[]>();
    for (const p of points) {
      const d = new Date(Number(p.time) * 1000);
      const k = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
      months.set(k, [...(months.get(k) ?? []), p.value[0] ?? 0]);
    }
    return [...months.values()].slice(-12).map((v) => Math.round(v.reduce((a, b) => a + b, 0) / v.length));
  } catch {
    return [];
  }
}
