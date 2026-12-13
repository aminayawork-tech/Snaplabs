import { NextRequest } from "next/server";
import { dfs, dfsConfigured, DfsError } from "@/lib/dataforseo";
import { domainAuthority } from "@/lib/freeSeo";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const CACHE_TTL = 24 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; payload: unknown }>();

const cleanTarget = (t: string) =>
  t.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");

export async function POST(req: NextRequest) {
  const { target: rawTarget, fresh } = await req.json();
  const target = cleanTarget(String(rawTarget ?? ""));
  if (!target || !/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/.test(target)) return Response.json({ error: "Enter a domain like example.com" }, { status: 400 });
  const hit = cache.get(target);
  if (!dfsConfigured()) {
    // Free mode: domain authority from Open PageRank; backlink lists need a paid index.
    if (!process.env.OPENPAGERANK_API_KEY) {
      return Response.json({ error: "not_configured", message: "Domain authority needs an Open PageRank key on a paid plan (free keys only work from one fixed IP address, which Vercel doesn't have). Full backlink lists need DataForSEO." }, { status: 503 });
    }
    try {
      const [a] = (await domainAuthority([target.split("/")[0]])) ?? [];
      return Response.json({
        mode: "free", target,
        summary: { rank: a?.authority ?? null, globalRank: a?.globalRank ?? null, backlinks: null, referringDomains: null, referringMainDomains: null, dofollow: null, brokenBacklinks: null, spamScore: null },
        backlinks: [], referringDomains: [],
      });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : "Something went wrong." }, { status: 502 });
    }
  }
  if (hit && !fresh && Date.now() - hit.at < CACHE_TTL) return Response.json(hit.payload);

  try {
    const common = { target, include_subdomains: true, rank_scale: "one_hundred" };
    const [summaryRes, linksRes, domainsRes] = await Promise.all([
      dfs("backlinks/summary/live", common),
      dfs("backlinks/backlinks/live", { ...common, mode: "one_per_domain", limit: 100, order_by: ["domain_from_rank,desc"] }),
      dfs("backlinks/referring_domains/live", { ...common, limit: 100, order_by: ["rank,desc"] }),
    ]);
    const s = summaryRes[0] ?? {};
    const payload = {
      mode: "dataforseo",
      target,
      summary: {
        rank: s.rank ?? null,
        backlinks: s.backlinks ?? 0,
        referringDomains: s.referring_domains ?? 0,
        referringMainDomains: s.referring_main_domains ?? 0,
        dofollow: (s.backlinks ?? 0) - (s.referring_links_attributes?.nofollow ?? 0),
        brokenBacklinks: s.broken_backlinks ?? 0,
        spamScore: s.backlinks_spam_score ?? null,
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      backlinks: (linksRes[0]?.items ?? []).map((b: any) => ({
        urlFrom: b.url_from ?? "",
        domainFrom: b.domain_from ?? "",
        domainRank: b.domain_from_rank ?? null,
        urlTo: b.url_to ?? "",
        anchor: b.anchor ?? "",
        dofollow: Boolean(b.dofollow),
        type: b.item_type ?? "",
        firstSeen: b.first_seen ? String(b.first_seen).slice(0, 10) : "",
      })),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      referringDomains: (domainsRes[0]?.items ?? []).map((d: any) => ({
        domain: d.domain ?? "",
        rank: d.rank ?? null,
        backlinks: d.backlinks ?? 0,
        firstSeen: d.first_seen ? String(d.first_seen).slice(0, 10) : "",
      })),
    };
    cache.set(target, { at: Date.now(), payload });
    return Response.json(payload);
  } catch (e) {
    return Response.json({ error: e instanceof DfsError ? e.message : "Something went wrong." }, { status: 502 });
  }
}
