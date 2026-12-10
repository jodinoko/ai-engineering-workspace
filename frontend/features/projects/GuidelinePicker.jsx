import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Folder, FolderRoot } from "lucide-react";
import { Button, Dialog } from "../../components/ui";
import { request } from "../../lib/request";
import { filename, indexCatalogUrl } from "../knowledge/api";
import { FolderCheckbox } from "../knowledge/IndexStatus";
import { documentKey } from "./reviewData";

function folder(name, path) {
  return { name, path, folders: new Map(), files: [], documents: [] };
}

function sourceTree(source) {
  const root = folder(source.name, "");
  for (const { path, status } of source.documents) {
    const doc = { path, source_id: source.id, indexed: !source.error && status === "indexed" };
    doc.key = documentKey(doc);
    let node = root;
    node.documents.push(doc);
    for (const part of path.split("/").slice(0, -1)) {
      if (!node.folders.has(part)) node.folders.set(part, folder(part, [node.path, part].filter(Boolean).join("/")));
      node = node.folders.get(part);
      node.documents.push(doc);
    }
    node.files.push(doc);
  }
  return { ...root, error: source.error, id: source.id };
}

function GuidelineFolder({ node, isRoot = false, query, selected, toggle }) {
  const [open, setOpen] = useState(isRoot);
  const indexed = node.documents.filter((doc) => doc.indexed);
  const matches = (path) => path.toLocaleLowerCase().includes(query);
  if (query && !matches(node.name) && !node.documents.some((doc) => matches(doc.path))) return null;
  const childQuery = matches(node.name) ? "" : query;
  const expanded = !!query || open;
  const Icon = isRoot ? FolderRoot : Folder;
  return <div>
    <div className="index-folder-row">
      <FolderCheckbox label={"Выбрать папку · " + (node.path || node.name)} eligible={indexed.length}
        selected={indexed.filter((doc) => selected.has(doc.key)).length}
        onChange={(checked) => { toggle(indexed, checked); if (checked) setOpen(true); }} />
      <Button className="treeitem" icon={expanded ? ChevronDown : ChevronRight} aria-expanded={expanded}
        onClick={() => setOpen(!open)} title={node.path || node.name}>
        <Icon /><span className="index-entry-name">{node.name}</span>
        <span className="meta">{indexed.length}/{node.documents.length}</span>
      </Button>
    </div>
    {expanded && <div className="indent">
      {node.error && <p className="index-warning">{node.error}</p>}
      {!node.error && !node.documents.length && <p className="meta">Нет документов</p>}
      {Array.from(node.folders.values(), (child) => <GuidelineFolder key={child.path} node={child}
        query={childQuery} selected={selected} toggle={toggle} />)}
      {node.files.filter((doc) => !childQuery || matches(doc.path)).map((doc) =>
        <label key={doc.key} className="review-doc-row" title={doc.path}>
          <input type="checkbox" className="index-checkbox" aria-label={doc.path}
            checked={doc.indexed && selected.has(doc.key)} disabled={!doc.indexed}
            onChange={(event) => toggle([doc], event.target.checked)} />
          <FileText /><span className="index-entry-name">{filename(doc.path)}</span>
          {!doc.indexed && <span className="index-status index-pending"><i className="index-dot" />Требуется индексация</span>}
        </label>)}
    </div>}
  </div>;
}

export default function GuidelinePicker({ settingsUrl, documents, onClose, onSaved }) {
  const [sources, setSources] = useState(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set(documents.map(documentKey)));
  const [loadingError, setLoadingError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoadingError("");
    request(indexCatalogUrl, { signal: controller.signal }).then(({ sources }) => {
      if (!controller.signal.aborted) setSources(sources.map(sourceTree));
    }).catch((e) => { if (!controller.signal.aborted) setLoadingError(e.message); });
    return () => controller.abort();
  }, [retry]);
  function toggle(docs, checked) {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const doc of docs) {
        if (checked) next.add(doc.key);
        else next.delete(doc.key);
      }
      return next;
    });
  }
  const chosen = useMemo(() => (sources || []).flatMap((node) =>
    node.documents.filter((doc) => doc.indexed && selected.has(doc.key)).map(({ source_id, path }) => ({ source_id, path }))),
  [sources, selected]);
  async function save() {
    setSaving(true);
    setSaveError("");
    try {
      const data = await request(settingsUrl, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documents: chosen }) });
      onSaved(data.documents);
    } catch (e) { setSaveError(e.message); setSaving(false); }
  }
  const search = query.trim().toLocaleLowerCase();
  const visible = sources?.filter((node) => !search || node.name.toLocaleLowerCase().includes(search) ||
    node.documents.some((doc) => doc.path.toLocaleLowerCase().includes(search)));
  return <Dialog title="Общие гайдлайны ревью" onClose={() => { if (!saving) onClose(); }}>
    <p className="meta">Этот набор используется для новых ревью во всех проектах.</p>
    <label className="field">Поиск по проекту, папке или файлу
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
    </label>
    <fieldset className="review-doc-tree" disabled={saving} aria-label="Гайдлайны из базы знаний">
      {loadingError ? <p className="danger" role="alert">{loadingError} <Button onClick={() => setRetry(retry + 1)}>Повторить</Button></p> :
        !sources ? <p className="meta" role="status">Загрузка базы знаний…</p> :
        !visible.length ? <p className="meta">{search ? "Ничего не найдено." : "В базе знаний нет проектов."}</p> :
        visible.map((node) => <GuidelineFolder key={node.id} isRoot node={node} query={search} selected={selected} toggle={toggle} />)}
    </fieldset>
    {sources && selected.size > chosen.length && <p className="meta">
      Недоступных документов в сохранённом выборе · {selected.size - chosen.length}. При сохранении они будут исключены.
    </p>}
    {saveError && <p className="danger" role="alert">{saveError}</p>}
    <div className="row"><span className="meta">Выбрано · {chosen.length}</span><div className="actions">
      <Button onClick={onClose} disabled={saving}>Отмена</Button>
      <Button className="cta" onClick={save} disabled={!sources || saving}>{saving ? "Сохранение…" : "Сохранить выбор"}</Button>
    </div></div>
  </Dialog>;
}
