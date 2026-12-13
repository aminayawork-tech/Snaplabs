"use client";
import { useEffect, useMemo, useState } from "react";
import { SEO_COUNTRIES } from "@/lib/seoCountries";
import { downloadCSV } from "@/lib/csv";
import { getSaved, putSaved, listSaved, deleteSaved, syncSaved } from "@/lib/savedResearch";
import { RecentResearch, SavedBar, type RecentItem } from "./RecentResearch";

interface KeywordRow { keyword: string; volume: number | null; kd: number | null; cpc: number | null; competition: string | null; intent: string | null; trend: number[]; popularity?: number | null }
interface Cluster { name: string; pillar: string; intent: string; keywords: KeywordRow[]; volume: number; popularity?: number; avgKd: number | null }
interface SerpRow { position: number | null; title: string; url: string; domain: string; description: string; authority?: number | null }
interface Paa { question: string; answer: string; url: string }
interface ResearchData {
  mode?: "free" | "dataforseo";
  keyword: string; country: string; seed: KeywordRow | null; ideas: KeywordRow[]; longtail: KeywordRow[]; questions?: string[];
  clusters: Cluster[]; paa: Paa[]; related: string[]; serp: SerpRow[]; serpFeatures: string[];
  errors: Record<string, string>; notes?: Record<string, string>;
}
interface BacklinkData {
  mode?: "free" | "dataforseo";
  target: string;
  summary: { rank: number | null; globalRank?: number | null; backlinks: number | null; referringDomains: number | null; referringMainDomains: number | null; dofollow: number | null; brokenBacklinks: number | null; spamScore: number | null };
  backlinks: { urlFrom: string; domainFrom: string; domainRank: number | null; urlTo: string; anchor: string; dofollow: boolean; type: string; firstSeen: string }[];
  referringDomains: { domain: string; rank: number | null; backlinks: number; firstSeen: string }[];
}

type Section = "ideas" | "longtail" | "clusters" | "paa" | "serp";

// Difficulty bands in the style of Ahrefs.
function kdBand(kd: number | null) {
  if (kd === null) return { label: "—", cls: "bg-slate-100 text-slate-400" };
  if (kd < 15) return { label: "Very easy", cls: "bg-emerald-100 text-emerald-700" };
  if (kd < 30) return { label: "Easy", cls: "bg-lime-100 text-lime-700" };
  if (kd < 50) return { label: "Medium", cls: "bg-amber-100 text-amber-700" };
  if (kd < 70) return { label: "Hard", cls: "bg-orange-100 text-orange-700" };
  if (kd < 85) return { label: "Very hard", cls: "bg-red-100 text-red-700" };
  return { label: "Super hard", cls: "bg-red-200 text-red-800" };
}

const fmt = (n: number | null) => (n === null ? "—" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : `${n}`);
const money = (n: number | null) => (n === null ? "—" : `$${n.toFixed(2)}`);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const googleUrl = (kw: string, country: string) => `https://www.google.com/search?q=${encodeURIComponent(kw)}&gl=${country.toLowerCase()}&hl=${SEO_COUNTRIES[country]?.language ?? "en"}`;

function KdBadge({ kd }: { kd: number | null }) {
  const b = kdBand(kd);
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${b.cls}`} title={b.label}>
      {kd ?? "—"}<span className="font-normal opacity-80 hidden lg:inline">{kd !== null ? b.label : ""}</span>
    </span>
  );
}

function Spark({ data }: { data: number[] }) {
  if (data.length < 2 || !data.some(Boolean)) return <span className="text-slate-300 text-xs">—</span>;
  const max = Math.max(...data), W = 64, H = 18;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * W},${H - (v / max) * (H - 2) - 1}`).join(" ");
  return <svg viewBox={`0 0 ${W} ${H}`} className="w-16 h-[18px]"><polyline points={pts} fill="none" stroke="#275fe8" strokeWidth="1.5" strokeLinejoin="round" /></svg>;
}

const btn = "flex items-center gap-1.5 text-xs font-semibold border border-slate-200 bg-white text-slate-600 px-3 py-1.5 rounded-lg hover:border-[#275fe8] hover:text-[#275fe8] transition";
const DownloadIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-3.5 h-3.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>;

function KeywordTable({ rows, onPick, filename }: { rows: KeywordRow[]; onPick: (kw: string) => void; filename: string }) {
  const [sort, setSort] = useState<{ col: keyof KeywordRow; dir: 1 | -1 }>({ col: rows.some((r) => r.popularity != null) ? "popularity" : "volume", dir: -1 });
  const [maxKd, setMaxKd] = useState(100);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => (r.kd ?? 0) <= maxKd && (!q || r.keyword.includes(q)))
      .sort((a, b) => {
        const av = a[sort.col] ?? (sort.col === "keyword" ? "" : -1);
        const bv = b[sort.col] ?? (sort.col === "keyword" ? "" : -1);
        return (av > bv ? 1 : av < bv ? -1 : 0) * sort.dir;
      });
  }, [rows, sort, maxKd, query]);
  const visible = showAll ? filtered : filtered.slice(0, 50);

  const th = (col: keyof KeywordRow, label: string, cls = "") => (
    <th className={`px-3 py-2.5 font-semibold text-slate-500 cursor-pointer select-none hover:text-slate-800 ${cls}`}
      onClick={() => setSort((s) => ({ col, dir: s.col === col ? (s.dir === 1 ? -1 : 1) : col === "keyword" ? 1 : -1 }))}>
      {label}{sort.col === col ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
    </th>
  );

  if (!rows.length) return <p className="text-sm text-slate-400 py-10 text-center">No keywords found.</p>;
  const free = rows.some((r) => r.popularity != null);
  const hasKd = rows.some((r) => r.kd !== null);
  const hasCpc = rows.some((r) => r.cpc !== null);
  const hasTrend = rows.some((r) => r.trend.length > 1);

  return (
    <div>
      <div className="flex items-center gap-2 flex-wrap mb-3">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter keywords…"
          className="flex-1 min-w-[160px] border border-slate-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:border-[#275fe8]" />
        {hasKd && <select value={maxKd} onChange={(e) => setMaxKd(Number(e.target.value))} className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm bg-white">
          <option value={100}>Any difficulty</option>
          <option value={29}>Easy (KD ≤ 29)</option>
          <option value={49}>Up to medium (KD ≤ 49)</option>
          <option value={69}>Up to hard (KD ≤ 69)</option>
        </select>}
        <span className="text-xs text-slate-400">{filtered.length} keywords</span>
        <button className={btn} onClick={() => free
          ? downloadCSV(filename, ["Keyword", "Popularity (est. 1-100)", "Intent (est.)", "Words"], filtered.map((r) => [r.keyword, r.popularity, r.intent, r.keyword.split(/\s+/).length]))
          : downloadCSV(filename, ["Keyword", "Volume", "KD", "Difficulty", "CPC", "Competition", "Intent", "Trend (12 mo)"],
              filtered.map((r) => [r.keyword, r.volume, r.kd, kdBand(r.kd).label, r.cpc, r.competition, r.intent, r.trend.join(" ")]))}>
          <DownloadIcon />Export CSV
        </button>
      </div>
      <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-left">
            <tr>{th("keyword", "Keyword")}{free ? th("popularity", "Popularity (est.)") : th("volume", "Volume", "text-right")}{hasKd && th("kd", "KD")}{hasCpc && th("cpc", "CPC", "text-right")}{th("intent", free ? "Intent (est.)" : "Intent")}{hasTrend && <th className="px-3 py-2.5 font-semibold text-slate-500">Trend</th>}</tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.keyword} className="border-t border-slate-100 hover:bg-slate-50">
                <td className="px-3 py-2">
                  <button onClick={() => onPick(r.keyword)} className="text-left font-medium text-slate-800 hover:text-[#275fe8] hover:underline" title="Research this keyword">{r.keyword}</button>
                </td>
                {free ? (
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <div className="w-20 h-1.5 bg-slate-100 rounded-full overflow-hidden"><div className="h-full bg-[#275fe8] rounded-full" style={{ width: `${r.popularity ?? 0}%` }} /></div>
                      <span className="text-xs tabular-nums text-slate-500">{r.popularity}</span>
                    </div>
                  </td>
                ) : <td className="px-3 py-2 text-right tabular-nums text-slate-700">{fmt(r.volume)}</td>}
                {hasKd && <td className="px-3 py-2"><KdBadge kd={r.kd} /></td>}
                {hasCpc && <td className="px-3 py-2 text-right tabular-nums text-slate-600">{money(r.cpc)}</td>}
                <td className="px-3 py-2 text-xs text-slate-500 capitalize">{r.intent ?? "—"}</td>
                {hasTrend && <td className="px-3 py-2"><Spark data={r.trend} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filtered.length > 50 && !showAll && (
        <button onClick={() => setShowAll(true)} className="w-full text-sm text-[#275fe8] font-semibold py-3 hover:underline">Show all {filtered.length}</button>
      )}
    </div>
  );
}

function NotConfigured({ message }: { message: string }) {
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 text-sm text-amber-900">
      <p className="font-semibold mb-1">Not connected yet</p>
      <p className="text-xs mb-3">{message}</p>
      <ol className="text-xs space-y-1 list-decimal pl-4">
        <li>Sign up at dataforseo.com and add funds.</li>
        <li>Copy your <b>API login</b> and <b>API password</b> from the dashboard (API Access).</li>
        <li>In Vercel → Settings → Environment Variables add <code className="font-mono">DATAFORSEO_LOGIN</code> and <code className="font-mono">DATAFORSEO_PASSWORD</code>, then redeploy.</li>
      </ol>
    </div>
  );
}

async function post<T>(url: string, body: object): Promise<{ data?: T; error?: string; notConfigured?: string }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { return { error: res.status === 504 ? "The search timed out. Try again." : `Server error (${res.status}).` }; }
    if (json.error === "not_configured") return { notConfigured: json.message };
    if (json.error) return { error: json.error };
    return { data: json };
  } catch {
    return { error: "Couldn't reach the server." };
  }
}

export default function KeywordResearchView() {
  const [keyword, setKeyword] = useState("");
  const [country, setCountry] = useState("US");
  const [data, setData] = useState<ResearchData | null>(null);
  const [savedAt, setSavedAt] = useState<number>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notConfigured, setNotConfigured] = useState("");
  const [section, setSection] = useState<Section>("ideas");
  const [recent, setRecent] = useState<RecentItem[]>([]);

  const [domain, setDomain] = useState("");
  const [links, setLinks] = useState<BacklinkData | null>(null);
  const [linksSavedAt, setLinksSavedAt] = useState<number>();
  const [linksLoading, setLinksLoading] = useState(false);
  const [linksError, setLinksError] = useState("");
  const [linksTab, setLinksTab] = useState<"backlinks" | "domains">("backlinks");
  const [recentLinks, setRecentLinks] = useState<RecentItem[]>([]);

  const refreshRecent = () => {
    setRecent(listSaved<ResearchData>("keywords").map((e) => ({ ...e, label: `${e.label}${e.data.country !== "US" ? ` · ${e.data.country}` : ""}` })));
    setRecentLinks(listSaved<BacklinkData>("backlinks"));
  };
  useEffect(() => {
    refreshRecent();
    Promise.all([syncSaved("keywords"), syncSaved("backlinks")]).then(refreshRecent);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const research = async (kw: string, ctry = country, fresh = false) => {
    const k = kw.trim().toLowerCase();
    if (!k) return;
    setKeyword(k);
    setCountry(ctry);
    setError("");
    const key = `${ctry}|${k}`;
    if (!fresh) {
      const saved = getSaved<ResearchData>("keywords", key);
      if (saved) { setData(saved.data); setSavedAt(saved.updatedAt); return; }
    }
    setLoading(true);
    const res = await post<ResearchData>("/api/keywords/research", { keyword: k, country: ctry, fresh });
    setLoading(false);
    if (res.notConfigured) return setNotConfigured(res.notConfigured);
    if (res.error || !res.data) return setError(res.error ?? "Something went wrong.");
    setNotConfigured("");
    setData(res.data);
    setSection("ideas");
    if (!Object.keys(res.data.errors ?? {}).length) {
      putSaved("keywords", key, k, res.data);
      setSavedAt(Date.now());
      refreshRecent();
    } else setSavedAt(undefined);
  };

  const checkBacklinks = async (target: string, fresh = false) => {
    const t = target.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
    if (!t) return;
    setDomain(t);
    setLinksError("");
    if (!fresh) {
      const saved = getSaved<BacklinkData>("backlinks", t);
      if (saved) { setLinks(saved.data); setLinksSavedAt(saved.updatedAt); return; }
    }
    setLinksLoading(true);
    const res = await post<BacklinkData>("/api/keywords/backlinks", { target: t, fresh });
    setLinksLoading(false);
    if (res.notConfigured) return setLinksError(res.notConfigured);
    if (res.error || !res.data) return setLinksError(res.error ?? "Something went wrong.");
    setLinks(res.data);
    putSaved("backlinks", t, t, res.data);
    setLinksSavedAt(Date.now());
    refreshRecent();
  };

  const sections: { key: Section; label: string; count: number }[] = data ? [
    { key: "ideas", label: "Keyword Ideas", count: data.ideas.length },
    { key: "longtail", label: "Long-tail", count: data.longtail.length },
    { key: "clusters", label: "Clusters", count: data.clusters.length },
    { key: "paa", label: data.mode === "free" && !data.paa.length ? "Questions" : "People Also Ask", count: data.paa.length + (data.questions?.length ?? 0) },
    { key: "serp", label: "Google Results", count: data.serp.length },
  ] : [];
  const sectionError = data?.errors?.[section === "paa" ? "serp" : section];
  const file = (name: string) => `${slug(data?.keyword ?? "keywords")}-${name}.csv`;

  return (
    <div className="view-enter">
      <div className="mb-5">
        <h2 className="font-display text-[1.375rem] font-bold text-slate-900 tracking-tight">Keyword Research</h2>
        <p className="text-[0.875rem] text-slate-500 mt-1">Search volume, difficulty, long-tail ideas, topic clusters, People Also Ask, Google results and backlinks.</p>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); research(keyword); }} className="flex gap-2 mb-3 flex-wrap sm:flex-nowrap">
        <div className="flex-1 relative min-w-[200px]">
          <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder='Enter a keyword (e.g. "sonography school")'
            className="w-full pl-10 pr-4 py-3 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#275fe8] focus:ring-1 focus:ring-[#275fe8] bg-white" />
        </div>
        <select value={country} onChange={(e) => setCountry(e.target.value)} className="border border-slate-200 rounded-xl px-3 py-3 text-sm bg-white">
          {Object.entries(SEO_COUNTRIES).map(([code, c]) => <option key={code} value={code}>{c.name}</option>)}
        </select>
        <button type="submit" disabled={loading || !keyword.trim()}
          className="bg-[#275fe8] hover:bg-[#1a4fd0] disabled:opacity-60 text-white font-semibold px-5 py-3 rounded-xl text-sm transition flex items-center gap-2">
          {loading && <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />}
          {loading ? "Researching…" : "Research"}
        </button>
      </form>

      <RecentResearch className="mb-5" items={recent} activeKey={data ? `${data.country}|${data.keyword}` : null}
        onOpen={(key) => { const [c, ...kw] = key.split("|"); research(kw.join("|"), c); }}
        onDelete={(key) => { deleteSaved("keywords", key); refreshRecent(); }} />

      {notConfigured && <div className="mb-5"><NotConfigured message={notConfigured} /></div>}
      {error && <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm mb-4">{error}</div>}

      {loading && (
        <div className="flex flex-col items-center justify-center py-16 gap-3">
          <div className="w-8 h-8 border-4 border-[#eff6ff] border-t-[#275fe8] rounded-full animate-spin" />
          <p className="text-sm text-slate-500">Pulling keyword data, Google results and clustering topics…</p>
          <p className="text-xs text-slate-400">Usually 10–25 seconds</p>
        </div>
      )}

      {data && !loading && (
        <div className="flex flex-col gap-4 mb-10">
          {savedAt && <SavedBar savedAt={savedAt} onRefresh={() => research(data.keyword, data.country, true)} />}

          {data.mode === "free" && (
            <div className="bg-[#f0f7ff] border border-[#bfdbfe] rounded-xl px-4 py-2.5 text-xs text-slate-600">
              <strong className="text-[#275fe8]">Free mode</strong> — ideas, long-tail and questions come from real Google Autocomplete searches; popularity and difficulty are estimates. Connect DataForSEO later for exact monthly volumes and backlink lists.
            </div>
          )}
          {Object.values(data.notes ?? {}).map((n) => (
            <div key={n} className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-2 text-xs">{n}</div>
          ))}

          {/* Seed keyword overview */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
            <div className="flex items-start justify-between gap-4 flex-wrap mb-4">
              <div>
                <p className="text-[0.6875rem] font-semibold text-slate-400 uppercase tracking-[0.1em]">{SEO_COUNTRIES[data.country]?.name}</p>
                <h3 className="font-display text-xl font-bold text-slate-900">{data.keyword}</h3>
              </div>
              <a href={googleUrl(data.keyword, data.country)} target="_blank" rel="noopener noreferrer" className={btn}>
                <svg viewBox="0 0 24 24" className="w-3.5 h-3.5"><path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2.1-1.9 3.3-4.8 3.3-8z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.1a11 11 0 0 0 0 9.8l3.7-2.8z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4z"/></svg>
                Open in Google ↗
              </a>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {(data.mode === "free" ? [
                { label: "Keyword ideas", value: data.ideas.length, sub: "from Google Autocomplete" },
                { label: "Difficulty (est.)", value: data.seed?.kd ?? "—", sub: data.seed?.kd != null ? `${kdBand(data.seed.kd).label} · from who ranks` : "needs Google results (Serper key)" },
                { label: "Questions", value: (data.questions?.length ?? 0) + data.paa.length, sub: "people are asking" },
                { label: "Intent (est.)", value: data.seed?.intent ?? "—", sub: "" },
              ] : [
                { label: "Search volume", value: fmt(data.seed?.volume ?? null), sub: "per month" },
                { label: "Keyword difficulty", value: data.seed?.kd ?? "—", sub: kdBand(data.seed?.kd ?? null).label },
                { label: "CPC", value: money(data.seed?.cpc ?? null), sub: data.seed?.competition ? `${data.seed.competition.toLowerCase()} competition` : "" },
                { label: "Intent", value: data.seed?.intent ?? "—", sub: "" },
              ]).map((m) => (
                <div key={m.label} className="bg-slate-50 rounded-xl px-4 py-3">
                  <p className="text-[0.6875rem] text-slate-400 font-semibold uppercase tracking-wide">{m.label}</p>
                  <p className="text-xl font-bold text-slate-900 capitalize mt-0.5">{m.value}</p>
                  {m.sub && <p className="text-xs text-slate-500 capitalize">{m.sub}</p>}
                </div>
              ))}
              <div className="bg-slate-50 rounded-xl px-4 py-3">
                <p className="text-[0.6875rem] text-slate-400 font-semibold uppercase tracking-wide mb-1.5">{data.mode === "free" ? "12-month interest (Google Trends)" : "12-month trend"}</p>
                <Spark data={data.seed?.trend ?? []} />
              </div>
            </div>
            {data.serpFeatures.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap mt-4">
                <span className="text-xs text-slate-400 mr-1">On the results page:</span>
                {data.serpFeatures.map((f) => <span key={f} className="text-[0.6875rem] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">{f.replace(/_/g, " ")}</span>)}
              </div>
            )}
          </div>

          {/* Sections */}
          <div className="flex gap-1 overflow-x-auto bg-slate-100 rounded-xl p-1">
            {sections.map((s) => (
              <button key={s.key} onClick={() => setSection(s.key)}
                className={`flex-1 whitespace-nowrap px-3 py-2 rounded-lg text-xs font-semibold transition ${section === s.key ? "bg-white text-[#275fe8] shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
                {s.label} <span className="opacity-60">({s.count})</span>
              </button>
            ))}
          </div>

          {sectionError && <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-2.5 text-xs">{sectionError}</div>}

          {section === "ideas" && <KeywordTable rows={data.ideas} onPick={(k) => research(k)} filename={file("keyword-ideas")} />}
          {section === "longtail" && <KeywordTable rows={data.longtail} onPick={(k) => research(k)} filename={file("long-tail")} />}

          {section === "clusters" && (
            <div>
              <div className="flex justify-end mb-3">
                <button className={btn} onClick={() => downloadCSV(file("clusters"), ["Cluster", "Pillar page", "Intent", "Keyword", "Volume", "KD", "CPC"],
                  data.clusters.flatMap((c) => c.keywords.map((k) => [c.name, c.pillar, c.intent, k.keyword, k.volume, k.kd, k.cpc])))}>
                  <DownloadIcon />Export CSV
                </button>
              </div>
              {!data.clusters.length && <p className="text-sm text-slate-400 py-10 text-center">Not enough keywords to cluster.</p>}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {data.clusters.map((c) => (
                  <div key={c.name} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-3 mb-1">
                      <p className="font-bold text-slate-900">{c.name}</p>
                      <div className="flex items-center gap-2 flex-shrink-0 text-xs text-slate-500">
                        <span>{c.volume ? `${fmt(c.volume)}/mo` : `${c.keywords.length} keywords`}</span>{c.avgKd !== null && <KdBadge kd={c.avgKd} />}
                      </div>
                    </div>
                    <p className="text-xs text-slate-500 mb-3"><span className="font-semibold text-slate-600">Pillar page:</span> {c.pillar} · <span className="capitalize">{c.intent}</span></p>
                    <div className="flex flex-wrap gap-1.5">
                      {c.keywords.map((k) => (
                        <button key={k.keyword} onClick={() => research(k.keyword)} className="text-xs bg-slate-50 border border-slate-200 rounded-full px-2.5 py-1 hover:border-[#275fe8] hover:text-[#275fe8]">
                          {k.keyword}{k.volume !== null && <span className="text-slate-400"> {fmt(k.volume)}</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {section === "paa" && (
            <div>
              <div className="flex justify-end mb-3">
                <button className={btn} onClick={() => downloadCSV(file("questions"), ["Question", "Source", "Answer snippet", "Source URL"],
                  [...data.paa.map((q) => [q.question, "People Also Ask", q.answer, q.url]), ...(data.questions ?? []).map((q) => [q, "Google Autocomplete", "", ""])])}>
                  <DownloadIcon />Export CSV
                </button>
              </div>
              {!data.paa.length && !(data.questions ?? []).length && <p className="text-sm text-slate-400 py-6 text-center">No questions found for this keyword.</p>}
              {data.paa.length > 0 && <p className="text-[0.6875rem] font-semibold text-slate-400 uppercase tracking-[0.1em] mb-2">People Also Ask (Google)</p>}
              <div className={`bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 ${data.paa.length ? "" : "hidden"}`}>
                {data.paa.map((q) => (
                  <div key={q.question} className="px-5 py-3.5">
                    <button onClick={() => research(q.question)} className="text-sm font-semibold text-slate-800 text-left hover:text-[#275fe8]">{q.question}</button>
                    {q.answer && <p className="text-xs text-slate-500 mt-1 leading-relaxed">{q.answer}</p>}
                    {q.url && <a href={q.url} target="_blank" rel="noopener noreferrer" className="text-xs text-[#275fe8] hover:underline">{q.url.replace(/^https?:\/\//, "").slice(0, 70)}</a>}
                  </div>
                ))}
              </div>
              {(data.questions ?? []).length > 0 && (
                <div className="mt-4">
                  <p className="text-[0.6875rem] font-semibold text-slate-400 uppercase tracking-[0.1em] mb-2">Questions people search (Google Autocomplete)</p>
                  <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
                    {(data.questions ?? []).map((q) => (
                      <button key={q} onClick={() => research(q)} className="block w-full text-left px-5 py-2.5 text-sm text-slate-800 hover:text-[#275fe8] hover:bg-slate-50">{q}</button>
                    ))}
                  </div>
                </div>
              )}
              {data.related.length > 0 && (
                <div className="mt-4">
                  <p className="text-[0.6875rem] font-semibold text-slate-400 uppercase tracking-[0.1em] mb-2">Related searches</p>
                  <div className="flex flex-wrap gap-1.5">
                    {data.related.map((r) => <button key={r} onClick={() => research(r)} className="text-xs bg-white border border-slate-200 rounded-full px-2.5 py-1 hover:border-[#275fe8] hover:text-[#275fe8]">{r}</button>)}
                  </div>
                </div>
              )}
            </div>
          )}

          {section === "serp" && (
            <div>
              <div className="flex justify-end gap-2 mb-3">
                <a href={googleUrl(data.keyword, data.country)} target="_blank" rel="noopener noreferrer" className={btn}>Open in Google ↗</a>
                <button className={btn} onClick={() => downloadCSV(file("google-results"), ["Position", "Title", "URL", "Domain", "Domain authority", "Description"], data.serp.map((r) => [r.position, r.title, r.url, r.domain, r.authority ?? "", r.description]))}>
                  <DownloadIcon />Export CSV
                </button>
              </div>
              {!data.serp.length && <p className="text-sm text-slate-400 py-6 text-center">No Google results yet{data.mode === "free" ? " — add a free Serper key to see them" : ""}.</p>}
              <div className={`overflow-x-auto border border-slate-200 rounded-xl bg-white ${data.serp.length ? "" : "hidden"}`}>
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-left text-slate-500">
                    <tr><th className="px-3 py-2.5 w-10">#</th><th className="px-3 py-2.5">Page</th><th className="px-3 py-2.5">Domain</th>{data.serp.some((r) => r.authority != null) && <th className="px-3 py-2.5">Authority</th>}<th className="px-3 py-2.5"></th></tr>
                  </thead>
                  <tbody>
                    {data.serp.map((r) => (
                      <tr key={r.url} className="border-t border-slate-100 align-top">
                        <td className="px-3 py-2.5 font-bold text-slate-400">{r.position}</td>
                        <td className="px-3 py-2.5">
                          <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#1a0dab] hover:underline">{r.title}</a>
                          <p className="text-xs text-emerald-700 truncate max-w-[520px]">{r.url}</p>
                          {r.description && <p className="text-xs text-slate-500 mt-0.5 max-w-[620px]">{r.description}</p>}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-slate-600 whitespace-nowrap">{r.domain}</td>
                        {data.serp.some((x) => x.authority != null) && <td className="px-3 py-2.5 text-xs font-semibold text-slate-700">{r.authority ?? "—"}</td>}
                        <td className="px-3 py-2.5">
                          <button onClick={() => { checkBacklinks(r.domain); document.getElementById("backlink-checker")?.scrollIntoView({ behavior: "smooth" }); }}
                            className="text-xs text-[#275fe8] font-semibold hover:underline whitespace-nowrap">Backlinks →</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Backlink checker */}
      <div id="backlink-checker" className="border-t border-slate-200 pt-6 mt-2">
        <h3 className="font-display text-lg font-bold text-slate-900">Backlink Checker</h3>
        <p className="text-sm text-slate-500 mb-3">See who links to any site: domain rank, referring domains and the strongest backlinks.</p>
        <form onSubmit={(e) => { e.preventDefault(); checkBacklinks(domain); }} className="flex gap-2 mb-3">
          <input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.com"
            className="flex-1 px-4 py-3 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-[#275fe8] focus:ring-1 focus:ring-[#275fe8] bg-white" />
          <button type="submit" disabled={linksLoading || !domain.trim()}
            className="bg-[#275fe8] hover:bg-[#1a4fd0] disabled:opacity-60 text-white font-semibold px-5 py-3 rounded-xl text-sm transition flex items-center gap-2">
            {linksLoading && <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />}
            {linksLoading ? "Checking…" : "Check backlinks"}
          </button>
        </form>
        <RecentResearch className="mb-4" items={recentLinks} activeKey={links?.target ?? null}
          onOpen={(key) => checkBacklinks(key)} onDelete={(key) => { deleteSaved("backlinks", key); refreshRecent(); }} />
        {linksError && <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-3 text-sm mb-4">{linksError}</div>}

        {links && !linksLoading && (
          <div className="flex flex-col gap-4">
            {linksSavedAt && <SavedBar savedAt={linksSavedAt} onRefresh={() => checkBacklinks(links.target, true)} />}
            <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
              {(links.mode === "free" ? [
                ["Domain authority", links.summary.rank ?? "—", "out of 100 · Open PageRank"],
                ["Global rank", links.summary.globalRank ? `#${links.summary.globalRank.toLocaleString()}` : "—", "among all websites"],
              ] : [
                ["Domain rank", links.summary.rank ?? "—", "out of 100"],
                ["Backlinks", fmt(links.summary.backlinks), ""],
                ["Referring domains", fmt(links.summary.referringDomains), ""],
                ["Dofollow links", fmt(links.summary.dofollow), ""],
                ["Broken backlinks", fmt(links.summary.brokenBacklinks), ""],
                ["Spam score", links.summary.spamScore ?? "—", "lower is better"],
              ]).map(([label, value, sub]) => (
                <div key={label as string} className="bg-white border border-slate-200 rounded-xl px-4 py-3">
                  <p className="text-[0.6875rem] text-slate-400 font-semibold uppercase tracking-wide">{label}</p>
                  <p className="text-xl font-bold text-slate-900 mt-0.5">{value}</p>
                  {sub && <p className="text-xs text-slate-400">{sub}</p>}
                </div>
              ))}
            </div>
            {links.mode === "free" && (
              <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5">Free mode shows domain authority only. Lists of individual backlinks and referring domains need a paid backlink index (DataForSEO).</p>
            )}
            <div className={`flex items-center justify-between gap-2 flex-wrap ${links.mode === "free" ? "hidden" : ""}`}>
              <div className="flex gap-1 bg-slate-100 rounded-xl p-1">
                {([["backlinks", `Top backlinks (${links.backlinks.length})`], ["domains", `Referring domains (${links.referringDomains.length})`]] as const).map(([k, l]) => (
                  <button key={k} onClick={() => setLinksTab(k)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${linksTab === k ? "bg-white text-[#275fe8] shadow-sm" : "text-slate-500"}`}>{l}</button>
                ))}
              </div>
              <button className={btn} onClick={() => linksTab === "backlinks"
                ? downloadCSV(`${slug(links.target)}-backlinks.csv`, ["Linking page", "Linking domain", "Domain rank", "Links to", "Anchor", "Dofollow", "Type", "First seen"],
                    links.backlinks.map((b) => [b.urlFrom, b.domainFrom, b.domainRank, b.urlTo, b.anchor, b.dofollow ? "yes" : "no", b.type, b.firstSeen]))
                : downloadCSV(`${slug(links.target)}-referring-domains.csv`, ["Domain", "Rank", "Backlinks", "First seen"],
                    links.referringDomains.map((d) => [d.domain, d.rank, d.backlinks, d.firstSeen]))}>
                <DownloadIcon />Export CSV
              </button>
            </div>
            <div className={`overflow-x-auto border border-slate-200 rounded-xl bg-white ${links.mode === "free" ? "hidden" : ""}`}>
              {linksTab === "backlinks" ? (
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-left text-slate-500">
                    <tr><th className="px-3 py-2.5">Linking page</th><th className="px-3 py-2.5">DR</th><th className="px-3 py-2.5">Anchor</th><th className="px-3 py-2.5">Links to</th><th className="px-3 py-2.5">Type</th><th className="px-3 py-2.5">First seen</th></tr>
                  </thead>
                  <tbody>
                    {links.backlinks.map((b) => (
                      <tr key={b.urlFrom + b.urlTo} className="border-t border-slate-100 align-top">
                        <td className="px-3 py-2 max-w-[320px]">
                          <p className="text-xs font-semibold text-slate-700">{b.domainFrom}</p>
                          <a href={b.urlFrom} target="_blank" rel="noopener noreferrer" className="text-xs text-[#275fe8] hover:underline break-all">{b.urlFrom.replace(/^https?:\/\//, "").slice(0, 80)}</a>
                        </td>
                        <td className="px-3 py-2 text-xs font-semibold text-slate-700">{b.domainRank ?? "—"}</td>
                        <td className="px-3 py-2 text-xs text-slate-600 max-w-[200px]">{b.anchor || <span className="text-slate-300">—</span>}</td>
                        <td className="px-3 py-2 text-xs text-slate-500 max-w-[220px] break-all">{b.urlTo.replace(/^https?:\/\//, "").slice(0, 60)}</td>
                        <td className="px-3 py-2"><span className={`text-[0.6875rem] font-semibold px-2 py-0.5 rounded-full ${b.dofollow ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{b.dofollow ? "dofollow" : "nofollow"}</span></td>
                        <td className="px-3 py-2 text-xs text-slate-400 whitespace-nowrap">{b.firstSeen}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-left text-slate-500">
                    <tr><th className="px-3 py-2.5">Domain</th><th className="px-3 py-2.5">Rank</th><th className="px-3 py-2.5 text-right">Backlinks</th><th className="px-3 py-2.5">First seen</th></tr>
                  </thead>
                  <tbody>
                    {links.referringDomains.map((d) => (
                      <tr key={d.domain} className="border-t border-slate-100">
                        <td className="px-3 py-2"><button onClick={() => checkBacklinks(d.domain)} className="text-sm font-medium text-slate-800 hover:text-[#275fe8] hover:underline">{d.domain}</button></td>
                        <td className="px-3 py-2 text-xs font-semibold text-slate-700">{d.rank ?? "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600">{fmt(d.backlinks)}</td>
                        <td className="px-3 py-2 text-xs text-slate-400">{d.firstSeen}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
