import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui";
import { request } from "../../lib/request";
import { filename, join } from "./api";

function covers(folder, item) {
  return folder.source_id === item.source_id && folder.kind === "folder" &&
    (!folder.path || item.path.startsWith(folder.path + "/"));
}

function ScopePicker({ index, scopes, onChange }) {
  const [open, setOpen] = useState(false);
  const groups = [];
  for (const source of open ? index.values() : []) {
    const options = [];
    for (const folder of source.folders.values()) {
      if (folder.indexed) options.push({ source_id: source.id, kind: "folder", path: folder.path });
    }
    for (const doc of source.documents.values()) {
      if (doc.status === "indexed") options.push({ source_id: source.id, kind: "document", path: doc.path });
    }
    if (options.length) groups.push({ source, options: options.sort((a, b) => a.path.localeCompare(b.path)) });
  }
  return <details className="search-scopes" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Область поиска · {scopes.length ? "Выбрано: " + scopes.length : "Вся База знаний"}</summary>
    {!groups.length && <p className="meta">Нет проиндексированных документов.</p>}
    {groups.map(({ source, options }) => <fieldset key={source.id}>
      <legend>{source.name}</legend>
      {options.map((item) => {
        const selected = scopes.find((s) => s.source_id === item.source_id && s.path === item.path && s.kind === item.kind);
        const inherited = scopes.some((s) => s !== selected && covers(s, item));
        return <label key={item.kind + ":" + item.path}>
          <input type="checkbox" checked={!!selected || inherited} disabled={inherited}
            onChange={() => onChange(selected ? scopes.filter((s) => s !== selected) :
              [...scopes.filter((s) => !covers(item, s)), item])} />
          {item.path ? item.path + (item.kind === "folder" ? "/" : "") : "Весь проект"}
        </label>;
      })}
    </fieldset>)}
    {!!scopes.length && <Button className="link" onClick={() => onChange([])}>Сбросить выбор</Button>}
  </details>;
}

export default function FragmentSearch({ sources, index, onOpen }) {
  const [query, setQuery] = useState("");
  const [scopes, setScopes] = useState([]);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);

  function reset() {
    pending.current?.abort();
    setResult(null);
    setBusy(false);
  }
  async function search(event) {
    event.preventDefault();
    if (!query.trim() || busy) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setResult(null);
    try {
      const data = await request("/api/knowledge/search", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: query.trim(), scopes }), signal: controller.signal,
      });
      if (!controller.signal.aborted) setResult(data);
    } catch (e) {
      if (!controller.signal.aborted) setResult({ error: e.message });
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div className="stack">
    <form className="stack" onSubmit={search}>
      <label className="field">Вопрос или ключевые слова
        <input type="search" autoFocus maxLength={2000} value={query} onChange={(e) => { reset(); setQuery(e.target.value); }} />
      </label>
      <ScopePicker index={index} scopes={scopes} onChange={(next) => { reset(); setScopes(next); }} />
      <div className="actions"><button type="submit" className="cta" disabled={busy || !query.trim()}>Найти фрагменты</button></div>
    </form>
    {busy && <span className="meta" role="status">Ищем фрагменты…</span>}
    {result?.error && <span className="danger" role="alert">{result.error}</span>}
    {result?.warnings?.map((message) => <span className="meta" role="status" key={message}>{message}</span>)}
    {result?.hits && <span className="meta" role="status">{result.hits.length ?
      "Найдено фрагментов: " + result.hits.length : "В выбранной области нет актуальных проиндексированных фрагментов."}</span>}
    {result?.hits?.map((hit) => {
      const source = sources.find((s) => s.id === hit.source_id);
      if (!source) return null;
      return <Button key={JSON.stringify([source.id, hit.path, hit.chunk])} className="docline fragment-hit"
        onClick={() => onOpen(source, "doc", hit.path, { page: hit.page, text: hit.text })}>
        <strong>{filename(hit.path)}</strong>
        <span className="meta">{join(source.name, hit.path)} · {hit.page && `стр. ${hit.page} · `}фрагмент {hit.chunk + 1}</span>
        <span className="fragment-text">{hit.text}</span>
      </Button>;
    })}
  </div>;
}
