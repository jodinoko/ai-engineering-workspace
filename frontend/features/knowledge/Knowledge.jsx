import { Fragment, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FilePlus2, FileText, Folder, FolderPlus, FolderRoot, MessagesSquare, RefreshCw, Search, Trash2 } from "lucide-react";
import { Button, Heading, Section } from "../../components/ui";
import AddProjectButton from "../../components/AddProjectButton";
import { request } from "../../lib/request";
import { ChatPanel, knowledgeScope } from "../chat/Chat";
import { AddEntry, RemoveEntry } from "./KnowledgeForms";
import DocumentSearch from "./DocumentSearch";
import DocumentView from "./DocumentView";
import { DocumentStatus, FolderCheckbox, FolderStatus } from "./IndexStatus";
import useKnowledgeIndex from "./useKnowledgeIndex";
import { filename, join, parent, sourcesUrl } from "./api";

export default function Knowledge({ indexing, modelRevision, panelScope, onAsk, onClosePanel, onExpand, chat, ...section }) {
  const askButton = useRef(null);
  const [sources, setSources] = useState([]);
  const [trees, setTrees] = useState({});
  const [selection, setSelection] = useState(null);
  const [expanded, setExpanded] = useState({});
  const [dialog, setDialog] = useState(null);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const [treeError, setTreeError] = useState("");
  const source = sources.find((s) => s.id === selection?.sourceId);
  const sourceId = source?.id;
  const tree = trees[sourceId];
  const doc = selection?.type === "doc";
  const current = selection?.path || "";
  const folder = doc ? parent(current) : current;
  const contents = tree?.[folder];
  const index = useKnowledgeIndex({ active: section.active, revision, modelRevision }, indexing);
  const sourceIndex = index.bySource.get(sourceId);
  const currentDoc = doc && sourceIndex?.documents.get(current);

  useEffect(() => {
    if (!section.active) return;
    const controller = new AbortController();
    request(sourcesUrl, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setSources(data);
    }).catch((e) => { if (!controller.signal.aborted) setNotice(e.message); });
    return () => controller.abort();
  }, [section.active, revision]);

  useEffect(() => {
    if (!sourceId || !section.active) return;
    const controller = new AbortController();
    setTreeError("");
    request(`${sourcesUrl}/${sourceId}/tree`, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setTrees((prev) => ({ ...prev, [sourceId]: data }));
    }).catch((e) => {
      if (!controller.signal.aborted) {
        setTreeError(e.message);
        setTrees((prev) => ({ ...prev, [sourceId]: null }));
      }
    });
    return () => controller.abort();
  }, [sourceId, section.active, revision]);

  function open(s, type, path = "", anchor = null, toggle = false, fromSearch = false) {
    const dir = type === "doc" ? parent(path) : path;
    const key = s.id + ":" + dir;
    setExpanded((prev) => {
      const next = { ...prev, [s.id + ":"]: true };
      let nested = "";
      for (const part of dir.split("/").filter(Boolean)) {
        nested = join(nested, part);
        next[s.id + ":" + nested] = true;
      }
      if (toggle && selection?.sourceId === s.id && selection.type === "folder" && selection.path === dir)
        next[key] = !prev[key];
      return next;
    });
    setSelection({ sourceId: s.id, type, path, anchor, fromSearch });
    if (panelScope) onAsk(knowledgeScope(s, path, type === "doc" ? "document" : "folder"));
    setTreeError("");
    setNotice("");
    section.setMenu(false);
  }
  function folderCheckbox(s, path) {
    const indexedSource = index.bySource.get(s.id);
    const stats = indexedSource?.folders.get(path);
    return <FolderCheckbox eligible={stats?.eligible} selected={stats?.selected}
      disabled={index.disabled || !!indexedSource?.error} label={"Выбрать для индексации · " + join(s.name, path)}
      onChange={(value) => index.toggle(s.id, path, value)} />;
  }
  function documentRow(s, path, compact = false) {
    return <Button key={path} icon={FileText} aria-label={filename(path)}
      className={"treeitem index-entry" + (s.id === sourceId && doc && current === path ? " pick" : "")}
      onClick={() => open(s, "doc", path)}>
      <span className="index-entry-name">{filename(path)}</span>
      <DocumentStatus doc={index.bySource.get(s.id)?.documents.get(path)} compact={compact} />
    </Button>;
  }
  function folderNode(s, path) {
    const key = s.id + ":" + path;
    const entries = trees[s.id]?.[path];
    const Icon = path ? Folder : FolderRoot;
    return <Fragment key={key}>
      <div className="index-folder-row">
        {folderCheckbox(s, path)}
        <Button icon={expanded[key] ? ChevronDown : ChevronRight} aria-expanded={!!expanded[key]} title={path || s.path}
          aria-label={path ? filename(path) : s.name}
          className={"treeitem index-entry" + (!path ? " treeproject" : "") + (s.id === sourceId && !doc && path === current ? " pick" : "")}
          onClick={() => open(s, "folder", path, null, true)}>
          <Icon /><span className="index-entry-name">{path ? filename(path) : s.name}</span>
          <FolderStatus source={index.bySource.get(s.id)} path={path} compact />
        </Button>
      </div>
      {expanded[key] && entries && <div className="indent">
        {entries.folders.map((name) => folderNode(s, join(path, name)))}
        {entries.documents.map((name) => documentRow(s, join(path, name), true))}
      </div>}
    </Fragment>;
  }
  const refresh = () => { setNotice(""); setRevision((n) => n + 1); };
  function sourceAdded(source) {
    setSources((prev) => [...prev.filter((s) => s.id !== source.id), source]);
    open(source, "folder");
    refresh();
  }
  function entryRemoved() {
    setDialog(null);
    setTrees({});
    if (current) {
      open(source, "folder", parent(current));
    } else {
      setSources((prev) => prev.filter((s) => s.id !== sourceId));
      setSelection(null);
      onClosePanel();
    }
    refresh();
  }
  const sidebar = <>
    <AddProjectButton endpoint={sourcesUrl} onAdded={sourceAdded} />
    <Button icon={Search} className={"treeitem" + (selection?.type === "search" ? " pick" : "")}
      onClick={() => { onClosePanel(); setSelection({ type: "search" }); section.setMenu(false); setNotice(""); }}>Поиск документов</Button>
    <div className="sideblock"><p className="kicker">Проекты</p>{sources.map((s) => folderNode(s, ""))}</div>
  </>;
  return <><Section {...section} title="База знаний" sidebar={sidebar} notice={notice}
    barAction={source && <button ref={askButton} type="button" className="btn" aria-expanded={!!panelScope}
      aria-controls={panelScope ? "knowledge-chat" : undefined}
      onClick={() => {
        if (panelScope) onClosePanel();
        else onAsk(knowledgeScope(source, current, doc ? "document" : "folder"));
      }}>
      <MessagesSquare aria-hidden="true" />Спросить
    </button>}
    crumb={source ? [source.name, current].filter(Boolean).join(" / ") : selection?.type === "search" ? "Поиск" : ""}>
    <div className="index-actions">
      <label><FolderCheckbox eligible={index.eligible} selected={index.selected} disabled={index.disabled}
        label="Выбрать всё для индексации" onChange={(value) => index.toggle(null, "", value)} />
        Выбрать всё для индексации</label>
      <Button className="cta" disabled={index.disabled || !index.selected} onClick={index.submit}>
        Проиндексировать ({index.selected})
      </Button>
      {index.loading && <span className="meta" role="status">Обновляем статусы…</span>}
      {index.message && <span className="meta" role="status">{index.message}</span>}
      {index.error && <div role="alert" className="index-warning">{index.error} <Button onClick={index.reload}>Повторить</Button></div>}
      {Array.from(index.bySource.values()).filter((s) => s.error).map((s) =>
        <div key={s.id} className="index-warning">{s.name} · {s.error}</div>)}
    </div>
    {(selection?.type === "search" || selection?.fromSearch) && <div className="stack" hidden={selection.type !== "search"}>
      <DocumentSearch key={modelRevision} sources={sources} index={index.bySource}
        onOpen={(s, type, path, anchor) => open(s, type, path, anchor, false, true)} />
    </div>}
    {selection?.fromSearch && <div><Button className="link" onClick={() => { onClosePanel(); setSelection({ type: "search" }); }}>
      ← К результатам поиска
    </Button></div>}
    {selection?.type === "search" ? null : !source ? (
      <Heading title="База знаний" detail={sources.length ? "Выберите папку проекта." : "Добавьте локальную папку с документами."} />
    ) : <>
      <Heading title={current ? filename(current) : source.name}
        detail={doc ? <><Folder />{folder || source.name} · <DocumentStatus doc={currentDoc} /></> :
          <>{join(source.path, folder)} · {folderCheckbox(source, folder)} <FolderStatus source={sourceIndex} path={folder} /></>}
        actions={<div className="actions">
          <Button icon={RefreshCw} onClick={refresh}>Обновить</Button>
          {!doc && <Button icon={FolderPlus} disabled={!contents} onClick={() => setDialog("folder")}>Новая папка</Button>}
          <Button icon={FilePlus2} className="cta" disabled={!contents} onClick={() => setDialog("document")}>Добавить документ</Button>
          <Button icon={Trash2} className="btn danger" onClick={() => setDialog("remove")}>Удалить</Button>
        </div>} />
      {treeError || !tree ? <p className="empty" role="status">{treeError || "Загрузка папки…"}</p> :
        doc ? (contents?.documents.includes(filename(current)) ? <>
          <div className="panel"><div className="panelhead"><FileText />Содержимое документа</div>
            <DocumentView key={sourceId + ":" + current + ":" + revision} source={sourceId} path={current} anchor={selection.anchor} />
          </div>
          {currentDoc?.error && <p className="danger" role="alert">{currentDoc.error}</p>}
        </> : <p className="empty">Документ недоступен.</p>) :
        !contents ? <p className="empty">Папка недоступна на Mac.</p> :
        !contents.folders.length && !contents.documents.length ? <p className="empty">Папка пуста.</p> : (
          <div className="stack">
            {contents.folders.map((n) => {
              const path = join(folder, n);
              return <div key={n} className="index-folder-row">{folderCheckbox(source, path)}
                <Button className="treeitem index-entry" icon={Folder} aria-label={n} onClick={() => open(source, "folder", path)}>
                  <span className="index-entry-name">{n}</span><FolderStatus source={sourceIndex} path={path} />
                </Button>
              </div>;
            })}
            {contents.documents.map((n) => documentRow(source, join(folder, n)))}
          </div>
        )}
    </>}
    {(dialog === "folder" || dialog === "document") && source && contents && <AddEntry kind={dialog}
      source={source} folder={folder} tree={tree} onClose={() => setDialog(null)} onAdd={(path) => {
        open(source, dialog === "folder" ? "folder" : "doc", path); setDialog(null); refresh();
      }} />}
    {dialog === "remove" && source && <RemoveEntry source={source} path={current}
      kind={doc ? "document" : current ? "folder" : "source"} onClose={() => setDialog(null)} onRemove={entryRemoved} />}
  </Section>
    {section.active && source && panelScope && <ChatPanel scope={panelScope} chat={chat}
      onExpand={onExpand} onClose={() => {
        onClosePanel();
        askButton.current?.focus({ preventScroll: true });
      }} />}
  </>;
}
