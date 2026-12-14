"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import categoryData from "@/data/categories.json";
import { COLUMNS, type Location, type Place } from "@/lib/types";

const PlacesMap = dynamic(() => import("./PlacesMap"), { ssr: false });

type Category = { id: string; path: string[]; count: number };
const CATEGORIES = categoryData.categories as Category[];
const label = (id: string) => id.replace(/_/g, " ");
const nf = new Intl.NumberFormat();

type Bbox = [number, number, number, number];
type Results = { total: number; rows: Place[]; ms: number; query: string };

export default function PlacesApp() {
  // --- filters ---
  const [areaMode, setAreaMode] = useState<"place" | "view">("place");
  const [location, setLocation] = useState<Location | null>(null);
  const [category, setCategory] = useState<Category | null>(null);
  const [name, setName] = useState("");
  const [web, setWeb] = useState(false);
  const [phone, setPhone] = useState(false);
  const [email, setEmail] = useState(false);
  const [hideClosed, setHideClosed] = useState(true);
  const [conf, setConf] = useState("0.5");

  // --- results / map ---
  const [viewBbox, setViewBbox] = useState<Bbox | null>(null);
  const [fitBbox, setFitBbox] = useState<Bbox | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (areaMode === "place" && location) {
      q.set("area", location.id);
      q.set("bbox", location.bbox.join(",")); // lets the server find the boundary faster
    }
    if (areaMode === "view" && viewBbox) q.set("bbox", viewBbox.map((n) => n.toFixed(5)).join(","));
    if (category) q.set("category", category.id);
    if (name.trim()) q.set("name", name.trim());
    if (web) q.set("web", "1");
    if (phone) q.set("phone", "1");
    if (email) q.set("email", "1");
    if (hideClosed) q.set("open", "1");
    if (Number(conf) > 0) q.set("conf", conf);
    return q;
  }, [areaMode, location, viewBbox, category, name, web, phone, email, hideClosed, conf]);

  const canSearch = areaMode === "place" ? !!location : !!viewBbox;

  async function runSearch() {
    if (!canSearch) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setLoading(true);
    setError(null);
    setSelectedId(null);
    try {
      const qs = query.toString();
      const res = await fetch(`/api/places?${qs}`, { signal: ac.signal });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? `Search failed (${res.status})`);
      setResults({ ...body, query: qs });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      if (abortRef.current === ac) setLoading(false);
    }
  }

  const exportName = [category?.id ?? "places", areaMode === "place" ? location?.name : "map-view"]
    .filter(Boolean)
    .join("_");

  // The browser already holds every result when the search returned them all, so export those
  // directly. Otherwise the server streams the full list (from its cached copy when it can).
  const haveAllRows = !!results && results.query === query.toString() && results.total <= results.rows.length;
  function exportFromBrowser(e: React.MouseEvent) {
    if (!haveAllRows || !results) return;
    e.preventDefault();
    const cell = (v: unknown) => {
      if (v == null) return "";
      const s = String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv =
      "\uFEFF" + [COLUMNS.join(","), ...results.rows.map((r) => COLUMNS.map((k) => cell(r[k])).join(","))].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), {
      href: url,
      download: `${exportName.replace(/[^\w.-]+/g, "_").slice(0, 80)}.csv`,
    });
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex h-dvh flex-col bg-slate-50 text-slate-900 md:flex-row">
      {/* ---------- Sidebar ---------- */}
      <aside className="flex w-full shrink-0 flex-col gap-4 overflow-y-auto border-b border-slate-200 bg-white p-4 md:w-96 md:border-b-0 md:border-r">
        <div>
          <h1 className="text-lg font-semibold">Business Finder</h1>
          <p className="text-xs text-slate-500">Overture Maps places · release {categoryData.release}</p>
        </div>

        <Section title="Area">
          <div className="mb-2 grid grid-cols-2 rounded-md bg-slate-100 p-0.5 text-sm">
            {(["place", "view"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setAreaMode(m)}
                className={`rounded px-2 py-1 ${areaMode === m ? "bg-white font-medium shadow-sm" : "text-slate-600"}`}
              >
                {m === "place" ? "City / region" : "Current map view"}
              </button>
            ))}
          </div>
          {areaMode === "place" ? (
            <LocationPicker
              value={location}
              onChange={(loc) => {
                setLocation(loc);
                if (loc) setFitBbox(loc.bbox);
              }}
            />
          ) : (
            <p className="text-xs text-slate-500">Searches whatever is visible on the map. Zoom in for faster results.</p>
          )}
          {areaMode === "place" && location && ["country", "region", "dependency"].includes(location.subtype) && (
            <p className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-800">
              Large area: searches over a whole {location.subtype === "region" ? "province/state" : "country"} are slow
              and may be cancelled after a few minutes. Narrow it to a city, or pick a specific category.
            </p>
          )}
        </Section>

        <Section title="Category">
          <CategoryPicker value={category} onChange={setCategory} />
        </Section>

        <Section title="Name contains">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && runSearch()}
            placeholder="e.g. dental, pizza, Tim Hortons"
            className="input"
          />
        </Section>

        <Section title="Must have">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <Check label="Website" checked={web} onChange={setWeb} />
            <Check label="Phone" checked={phone} onChange={setPhone} />
            <Check label="Email" checked={email} onChange={setEmail} />
          </div>
        </Section>

        <Section title="Quality">
          <div className="flex items-center gap-3 text-sm">
            <label className="flex items-center gap-2">
              Min confidence
              <select value={conf} onChange={(e) => setConf(e.target.value)} className="input w-auto py-1">
                <option value="0">Any</option>
                <option value="0.5">0.5</option>
                <option value="0.7">0.7</option>
                <option value="0.9">0.9</option>
              </select>
            </label>
            <Check label="Hide closed" checked={hideClosed} onChange={setHideClosed} />
          </div>
        </Section>

        <div className="flex gap-2">
          <button
            onClick={runSearch}
            disabled={!canSearch || loading}
            className="flex-1 rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {loading ? "Searching…" : "Search"}
          </button>
          <a
            href={canSearch ? `/api/export?${query}&filename=${encodeURIComponent(exportName)}` : undefined}
            onClick={exportFromBrowser}
            aria-disabled={!canSearch}
            className={`rounded-md border border-slate-300 px-3 py-2 text-sm font-medium ${canSearch ? "hover:bg-slate-50" : "pointer-events-none opacity-50"}`}
          >
            Export CSV
          </a>
        </div>

        {error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        {results && !error && (
          <p className="text-sm text-slate-600">
            {nf.format(results.total)}
            {results.total >= 250_000 ? "+" : ""} businesses found
            {results.total > results.rows.length ? ` · showing top ${nf.format(results.rows.length)}` : ""} ·{" "}
            {(results.ms / 1000).toFixed(1)}s
            {results.total > results.rows.length && (
              <span className="block text-xs text-slate-500">Export CSV to get all of them.</span>
            )}
          </p>
        )}
        <p className="mt-auto text-[11px] leading-snug text-slate-400">
          Data © Overture Maps Foundation and contributors (CDLA-Permissive-2.0 / ODbL). Basemap © OpenFreeMap, OpenStreetMap.
        </p>
      </aside>

      {/* ---------- Map + table ---------- */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="relative h-[42vh] shrink-0 md:h-[45%]">
          <PlacesMap
            places={results?.rows ?? []}
            fitBbox={fitBbox}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onBoundsChange={setViewBbox}
          />
          {loading && (
            <div className="absolute inset-x-0 top-0 h-1 animate-pulse bg-blue-500" />
          )}
        </div>
        <ResultsTable rows={results?.rows ?? []} selectedId={selectedId} onSelect={setSelectedId} />
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</div>
      {children}
    </div>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-1.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function LocationPicker({ value, onChange }: { value: Location | null; onChange: (l: Location | null) => void }) {
  const [text, setText] = useState("");
  const [options, setOptions] = useState<Location[]>([]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const q = text.trim();
    if (q.length < 2) return;
    const ac = new AbortController();
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const res = await fetch(`/api/locations?q=${encodeURIComponent(q)}`, { signal: ac.signal });
        const body = await res.json();
        setOptions(body.locations ?? []);
        setOpen(true);
      } catch {
        /* aborted or failed; keep previous options */
      } finally {
        if (!ac.signal.aborted) setBusy(false);
      }
    }, 450);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [text]);

  const shown = text.trim().length >= 2 ? options : [];
  if (value) {
    return (
      <div className="flex items-center justify-between rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm">
        <span>
          <span className="font-medium">{value.name}</span>{" "}
          <span className="text-slate-500">· {describeLocation(value)}</span>
        </span>
        <button onClick={() => onChange(null)} className="text-slate-500 hover:text-slate-900" aria-label="Clear">
          ✕
        </button>
      </div>
    );
  }
  return (
    <div className="relative">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => shown.length > 0 && setOpen(true)}
        placeholder="Type a city, county, province, country…"
        className="input"
      />
      {busy && <span className="absolute right-3 top-2.5 text-xs text-slate-400">searching…</span>}
      {open && shown.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-slate-200 bg-white text-sm shadow-lg">
          {shown.map((o) => (
            <li key={o.id}>
              <button
                className="w-full px-3 py-1.5 text-left hover:bg-slate-100"
                onClick={() => {
                  onChange(o);
                  setOpen(false);
                  setText("");
                }}
              >
                <span className="font-medium">{o.name}</span>{" "}
                <span className="text-slate-500">· {describeLocation(o)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && !busy && text.trim().length >= 2 && shown.length === 0 && (
        <p className="mt-1 text-xs text-slate-500">No matches. Try the official name (e.g. &quot;Toronto&quot;).</p>
      )}
    </div>
  );
}

function describeLocation(l: Location) {
  return [l.subtype, l.region ?? l.country].filter(Boolean).join(", ");
}

function CategoryPicker({ value, onChange }: { value: Category | null; onChange: (c: Category | null) => void }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const matches = useMemo(() => {
    const t = text.trim().toLowerCase().replace(/\s+/g, "_");
    if (!t) return CATEGORIES.slice(0, 40);
    return CATEGORIES.filter((c) => c.id.includes(t)).slice(0, 40);
  }, [text]);

  if (value) {
    return (
      <div className="flex items-start justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm">
        <span>
          <span className="font-medium capitalize">{label(value.id)}</span>
          <span className="block text-xs text-slate-500">
            {value.path.map(label).join(" › ")} · includes all sub-categories
          </span>
        </span>
        <button onClick={() => onChange(null)} className="text-slate-500 hover:text-slate-900" aria-label="Clear">
          ✕
        </button>
      </div>
    );
  }
  return (
    <div className="relative">
      <input
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Any category · type e.g. dentist, plumber"
        className="input"
      />
      {open && matches.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-slate-200 bg-white text-sm shadow-lg">
          {matches.map((c) => (
            <li key={c.id}>
              <button
                className="w-full px-3 py-1.5 text-left hover:bg-slate-100"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(c);
                  setOpen(false);
                  setText("");
                }}
              >
                <span className="capitalize">{label(c.id)}</span>{" "}
                <span className="text-xs text-slate-400">{nf.format(c.count)} worldwide</span>
                {c.path.length > 1 && (
                  <span className="block truncate text-xs text-slate-500">{c.path.slice(0, -1).map(label).join(" › ")}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ResultsTable({
  rows,
  selectedId,
  onSelect,
}: {
  rows: Place[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const selectedRow = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    selectedRow.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedId]);

  if (!rows.length) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-sm text-slate-500">
        Pick an area and search to see businesses here.
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-white">
      <table className="w-full min-w-[900px] text-left text-sm">
        <thead className="sticky top-0 z-10 bg-slate-100 text-xs uppercase tracking-wide text-slate-600">
          <tr>
            {["Name", "Category", "Website", "Phone", "Email", "Address", "City", "Conf."].map((h) => (
              <th key={h} className="px-3 py-2 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const id = String(r.overture_id);
            const selected = id === selectedId;
            const website = first(r.website);
            return (
              <tr
                key={id}
                ref={selected ? selectedRow : undefined}
                onClick={() => onSelect(id)}
                className={`cursor-pointer border-b border-slate-100 align-top ${selected ? "bg-blue-50" : "hover:bg-slate-50"}`}
              >
                <td className="px-3 py-1.5 font-medium">{r.name}</td>
                <td className="px-3 py-1.5 capitalize text-slate-600">{r.category ? label(String(r.category)) : ""}</td>
                <td className="max-w-56 truncate px-3 py-1.5">
                  {website && (
                    <a href={website} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline" onClick={(e) => e.stopPropagation()}>
                      {website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
                    </a>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-1.5">{first(r.phone)}</td>
                <td className="max-w-56 truncate px-3 py-1.5">{first(r.email)}</td>
                <td className="px-3 py-1.5 text-slate-600">{r.address}</td>
                <td className="px-3 py-1.5 text-slate-600">{r.city}</td>
                <td className="px-3 py-1.5 tabular-nums text-slate-500">{r.confidence != null ? Number(r.confidence).toFixed(2) : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const first = (v: string | number | null) => (v == null ? "" : String(v).split(" ; ")[0]);
