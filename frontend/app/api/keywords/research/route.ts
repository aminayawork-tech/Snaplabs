import { NextRequest } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { dfs, dfsConfigured, DfsError } from "@/lib/dataforseo";
import { SEO_COUNTRIES } from "@/lib/seoCountries";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

interface KeywordRow {
  keyword: string;
  volume: number | null;
  kd: number | null;
  cpc: number | null;
  competition: string | null;
  intent: string | null;
  trend: number[];
}

// Repeat searches within a warm instance don't re-spend DataForSEO credits.
const CACHE_TTL = 24 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; payload: unknown }>();

// Labs endpoints return either the keyword fields directly or nested under keyword_data.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toRow(raw: any): KeywordRow | null {
  const item = raw?.keyword_data ?? raw;
  if (!item?.keyword) return null;
  const info = item.keyword_info ?? {};
  const monthly: { year: number; month: number; search_volume: number }[] = info.monthly_searches ?? [];
  return {
    keyword: item.keyword,
    volume: info.search_volume ?? null,
    kd: item.keyword_properties?.keyword_difficulty ?? null,
    cpc: info.cpc ?? null,
    competition: info.competition_level ?? null,
    intent: item.search_intent_info?.main_intent ?? null,
    trend: [...monthly].sort((a, b) => a.year - b.year || a.month - b.month).slice(-12).map((m) => m.search_volume ?? 0),
  };
}

const rows = (items: unknown[]) =>
  items.map(toRow).filter((r): r is KeywordRow => r !== null).sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));

export async function POST(req: NextRequest) {
  const started = Date.now();
  const { keyword: rawKeyword, country: rawCountry, fresh } = await req.json();
  const keyword = String(rawKeyword ?? "").trim().toLowerCase();
  if (!keyword) return Response.json({ error: "Keyword required" }, { status: 400 });
  if (!dfsConfigured()) {
    return Response.json({ error: "not_configured", message: "Add DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD in Vercel to turn on Keyword Research." }, { status: 503 });
  }
  const country = SEO_COUNTRIES[rawCountry] ? rawCountry : "US";
  const { location, language } = SEO_COUNTRIES[country];
  const cacheKey = `${country}|${keyword}`;
  const hit = cache.get(cacheKey);
  if (hit && !fresh && Date.now() - hit.at < CACHE_TTL) return Response.json(hit.payload);

  const base = { location_code: location, language_code: language };
  const errors: Record<string, string> = {};
  const safe = async <T,>(section: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await fn(); } catch (e) {
      errors[section] = e instanceof DfsError ? e.message : "Something went wrong.";
      return fallback;
    }
  };

  const [overview, ideasRes, suggestRes, serpRes] = await Promise.all([
    safe("overview", () => dfs("dataforseo_labs/google/keyword_overview/live", { ...base, keywords: [keyword] }), []),
    safe("ideas", () => dfs("dataforseo_labs/google/keyword_ideas/live", { ...base, keywords: [keyword], limit: 150, order_by: ["keyword_info.search_volume,desc"] }), []),
    safe("longtail", () => dfs("dataforseo_labs/google/keyword_suggestions/live", { ...base, keyword, limit: 150, order_by: ["keyword_info.search_volume,desc"] }), []),
    safe("serp", () => dfs("serp/google/organic/live/advanced", { ...base, keyword, depth: 20 }), []),
  ]);

  const seed = rows(overview[0]?.items ?? [])[0] ?? null;
  const ideas = rows(ideasRes[0]?.items ?? []).filter((r) => r.keyword !== keyword);
  const longtail = rows(suggestRes[0]?.items ?? []).filter((r) => r.keyword !== keyword && r.keyword.split(/\s+/).length >= 3);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const serpItems: any[] = serpRes[0]?.items ?? [];
  const serp = serpItems.filter((i) => i.type === "organic").map((i) => ({
    position: i.rank_group ?? i.rank_absolute ?? null,
    title: i.title ?? "",
    url: i.url ?? "",
    domain: i.domain ?? "",
    description: i.description ?? "",
  }));
  const paa = serpItems.filter((i) => i.type === "people_also_ask").flatMap((i) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (i.items ?? []).map((q: any) => ({
      question: q.title ?? "",
      answer: q.expanded_element?.[0]?.description ?? "",
      url: q.expanded_element?.[0]?.url ?? "",
    }))
  ).filter((q) => q.question);
  const related: string[] = serpItems.filter((i) => i.type === "related_searches").flatMap((i) => i.items ?? []).filter((s) => typeof s === "string");
  const serpFeatures = [...new Set(serpItems.map((i) => i.type).filter((t) => t && t !== "organic"))];

  // Group keywords into topic clusters with Claude (the cluster totals are computed here, not by the model).
  const pool = [...new Map([...ideas, ...longtail].map((r) => [r.keyword, r])).values()].slice(0, 160);
  let clusters: { name: string; pillar: string; intent: string; keywords: KeywordRow[]; volume: number; avgKd: number | null }[] = [];
  if (pool.length >= 5) {
    await safe("clusters", async () => {
      const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY ?? "" });
      const res = await anthropic.messages.create({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 3000,
        messages: [{
          role: "user",
          content: `Group these keywords related to "${keyword}" into 4-10 SEO topic clusters. Each cluster should be targetable by one pillar page plus supporting posts. Use every keyword at most once; skip irrelevant ones.

Keywords:
${pool.map((r) => r.keyword).join("\n")}

Reply with ONLY JSON: {"clusters":[{"name":"short topic name","pillar":"suggested pillar page title","intent":"informational|commercial|transactional|navigational","keywords":["exact keyword from the list"]}]}`,
        }],
      }, { timeout: Math.max(10000, 55000 - (Date.now() - started)), maxRetries: 0 });
      const text = res.content[0].type === "text" ? res.content[0].text : "";
      const parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
      const byKeyword = new Map(pool.map((r) => [r.keyword, r]));
      clusters = (parsed.clusters ?? []).map((c: { name: string; pillar: string; intent: string; keywords: string[] }) => {
        const kws = (c.keywords ?? []).map((k) => byKeyword.get(k.toLowerCase())).filter((r): r is KeywordRow => Boolean(r));
        const kds = kws.map((k) => k.kd).filter((n): n is number => n !== null);
        return {
          name: c.name, pillar: c.pillar, intent: c.intent, keywords: kws,
          volume: kws.reduce((s, k) => s + (k.volume ?? 0), 0),
          avgKd: kds.length ? Math.round(kds.reduce((a, b) => a + b, 0) / kds.length) : null,
        };
      }).filter((c: { keywords: KeywordRow[] }) => c.keywords.length).sort((a: { volume: number }, b: { volume: number }) => b.volume - a.volume);
    }, undefined);
  }

  const payload = { keyword, country, seed, ideas, longtail, clusters, paa, related, serp, serpFeatures, errors };
  if (!Object.keys(errors).length) cache.set(cacheKey, { at: Date.now(), payload });
  return Response.json(payload);
}
