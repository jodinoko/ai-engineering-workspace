import { useEffect, useState } from "react";
import { Button, Heading } from "../../components/ui";
import { request } from "../../lib/request";
import { filename, join, parent, sourcesUrl } from "./api";
import { DocumentStatus } from "./IndexStatus";

export default function DocumentSearch({ sources, index, onOpen }) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    const timer = setTimeout(async () => {
      const results = await Promise.allSettled(sources.map((source) =>
        request(`${sourcesUrl}/${source.id}/search?${new URLSearchParams({ q: query })}`, { signal: controller.signal })));
      if (controller.signal.aborted) return;
      const hits = [], errors = [];
      results.forEach((r, i) => {
        if (r.status === "fulfilled") hits.push(...r.value.map((h) => ({ ...h, source: sources[i] })));
        else errors.push(sources[i].name + " — " + r.reason.message);
      });
      setResult({ hits, errors });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, sources]);
  return <>
    <Heading title="Поиск документов" detail="По названию файлов и тексту Markdown и TXT" />
    <label className="field">Запрос<input type="search" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} /></label>
    <div className="stack">
      <span className="meta" role="status">{result ? "Найдено документов: " + result.hits.length : "Поиск…"}</span>
      {result?.errors.map((e) => <p key={e} className="meta">{e}</p>)}
      {result?.hits.map((h) => <Button key={h.source.id + ":" + h.path} className="docline"
        onClick={() => onOpen(h.source, "doc", h.path, h.index)}>
        <strong>{filename(h.path)}</strong><span className="meta">{join(h.source.name, parent(h.path))}</span>
        <DocumentStatus doc={index.get(h.source.id)?.documents.get(h.path)} />
        {h.snippet && <span>{h.snippet}</span>}
      </Button>)}
    </div>
  </>;
}
