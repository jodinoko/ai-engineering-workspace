import { Fragment, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  FolderRoot,
  HardDrive,
  Search,
  Trash2,
} from "lucide-react";
import { Badge, Button, Dialog, Heading, Section } from "../../components/ui";
import { AddEntry, ImportProject } from "./KnowledgeForms";

export default function Knowledge(section) {
  const [docs, setDocs] = useState([]);
  const [folders, setFolders] = useState([]);
  const [selection, setSelection] = useState({ type: "folder", id: -1 });
  const [expanded, setExpanded] = useState({});
  const [dialog, setDialog] = useState(null),
    [query, setQuery] = useState(""),
    [notice, setNotice] = useState("");
  const document = selection.type === "doc" ? docs.find((d) => d.id === selection.id) : null;
  const folder = document?.folder ?? (selection.type === "folder" ? selection.id : -1);
  const search = selection.type === "search";
  function ancestors(id) {
    const ids = [];
    for (let i = id; i !== -1; i = folders[i].parent) ids.unshift(i);
    return ids;
  }
  const path = (id) =>
    ancestors(id)
      .map((i) => folders[i].name)
      .join(" / ");
  const rootOf = (id) => ancestors(id)[0];
  function openFolder(id, toggle = false) {
    const opened = Object.fromEntries(ancestors(id).map((i) => [i, true]));
    if (toggle && selection.type === "folder" && selection.id === id) opened[id] = !expanded[id];
    setExpanded({ ...expanded, ...opened });
    setSelection({ type: "folder", id });
    section.setMenu(false);
    setNotice("");
  }
  function openDoc(d, anchor = null) {
    setExpanded((prev) => ({ ...prev, ...Object.fromEntries(ancestors(d.folder).map((i) => [i, true])) }));
    setSelection({ type: "doc", id: d.id, anchor });
    section.setMenu(false);
    setNotice("");
  }
  function tree(parent) {
    return folders.map((f, id) => {
      if (f.parent !== parent) return null;
      const Icon = f.source ? FolderRoot : Folder;
      return (
        <Fragment key={id}>
          <Button
            icon={expanded[id] ? ChevronDown : ChevronRight}
            className={
              "treeitem" +
              (f.source ? " treeproject" : "") +
              (selection.type === "folder" && selection.id === id ? " pick" : "")
            }
            aria-expanded={!!expanded[id]}
            onClick={() => openFolder(id, true)}
          >
            <Icon />
            {f.name}
          </Button>
          {expanded[id] &&
            (folders.some((child) => child.parent === id) || docs.some((d) => d.folder === id)) && (
              <div className="indent">
                {tree(id)}
                {docs
                  .filter((d) => d.folder === id)
                  .map((d) => (
                    <Button
                      key={d.id}
                      icon={FileText}
                      className={"treeitem" + (document?.id === d.id ? " pick" : "")}
                      onClick={() => openDoc(d)}
                    >
                      {d.name}
                    </Button>
                  ))}
              </div>
            )}
        </Fragment>
      );
    });
  }
  function importProject(name, directory, entries) {
    const next = [...folders],
      root = next.push({ name, directory, source: "local", parent: -1 }) - 1;
    const paths = new Map([["", root]]);
    const imported = entries.map((entry) => {
      let path = "",
        parent = root;
      for (const part of entry.path) {
        path += "/" + part;
        if (!paths.has(path)) paths.set(path, next.push({ name: part, parent }) - 1);
        parent = paths.get(path);
      }
      return { id: crypto.randomUUID(), name: entry.name, folder: parent, parts: entry.parts };
    });
    setFolders(next);
    setDocs((prev) => prev.concat(imported));
    setExpanded({ ...expanded, [root]: true });
    setSelection({ type: "folder", id: root });
    section.setMenu(false);
    setDialog(null);
    setNotice(
      imported.length
        ? "Добавлено документов: " + imported.length
        : "В выбранной папке нет документов Markdown или TXT.",
    );
  }
  function addEntry(name, parent, body) {
    setDialog(null);
    if (dialog === "folder") {
      const id = folders.length;
      setFolders([...folders, { name, parent }]);
      setExpanded({
        ...expanded,
        ...Object.fromEntries(ancestors(parent).map((i) => [i, true])),
        [id]: true,
      });
      setSelection({ type: "folder", id });
      setNotice("");
      return;
    }
    const d = { id: crypto.randomUUID(), name, folder: parent, parts: body.split(/\n\s*\n/) };
    setDocs((prev) => [...prev, d]);
    openDoc(d);
  }
  const sidebar = (
    <>
      <Button icon={FolderPlus} className="btn create" onClick={() => setDialog("project")}>
        Добавить проект
      </Button>
      <Button
        icon={Search}
        className={"treeitem" + (search ? " pick" : "")}
        onClick={() => {
          setSelection({ type: "search" });
          section.setMenu(false);
          setNotice("");
        }}
      >
        Поиск документов
      </Button>
      <div className="sideblock">
        <p className="kicker">Проекты</p>
        {tree(-1)}
      </div>
    </>
  );
  const children = folders.flatMap((f, id) => (f.parent === folder ? [id] : []));
  const files = docs.filter((d) => d.folder === folder);
  const term = query.trim().toLowerCase();
  const hits = search
    ? docs.flatMap((d) => {
        const index = d.parts.findIndex((p) => p.toLowerCase().includes(term));
        return index >= 0 || d.name.toLowerCase().includes(term) ? [{ d, index: Math.max(0, index) }] : [];
      })
    : [];
  return (
    <Section
      {...section}
      title="База знаний"
      crumb={search ? "Поиск" : path(folder)}
      sidebar={sidebar}
      notice={notice}
    >
      {search ? (
        <>
          <Heading title="Поиск документов" detail="По названию и тексту во всех проектах" />
          <label className="field">
            Запрос
            <input
              type="search"
              autoFocus
              placeholder="Например, таймаут"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="stack">
            <span className="meta">Найдено документов: {hits.length}</span>
            {hits.map(({ d, index }) => (
              <Button key={d.id} className="docline" onClick={() => openDoc(d, index)}>
                <strong>{d.name}</strong>
                <span className="meta">{path(d.folder)}</span>
                <span>{d.parts[index].slice(0, 125)}</span>
              </Button>
            ))}
          </div>
        </>
      ) : document ? (
        <>
          <Heading
            title={document.name}
            detail={
              <>
                <Folder />
                {folders[folder].name} · <Badge>Не проиндексирован</Badge>
              </>
            }
            actions={
              <Button icon={FilePlus2} onClick={() => setDialog("document")}>
                Добавить
              </Button>
            }
          />
          <div className="panel">
            <div className="panelhead">
              <FileText />
              Содержимое документа
            </div>
            <div className="docbody">
              {document.parts.map((p, i) => (
                <p key={i} className={"para" + (selection.anchor === i ? " focuspara" : "")}>
                  {p}
                </p>
              ))}
            </div>
          </div>
          <div className="row">
            <span className="meta">Индексация RAG не подключена.</span>
            <Button className="btn danger" icon={Trash2} onClick={() => setDialog("delete")}>
              Удалить
            </Button>
          </div>
        </>
      ) : !folders[folder] ? (
        <Heading
          title="База знаний"
          detail="Добавьте локальную папку с документами."
          actions={
            <Button icon={FolderPlus} className="cta" onClick={() => setDialog("project")}>
              Добавить проект
            </Button>
          }
        />
      ) : (
        <>
          <Heading
            title={folders[folder].name}
            detail={
              folders[folder].source && (
                <>
                  <HardDrive />
                  Локальная папка
                  {folders[folder].directory &&
                    folders[folder].directory !== folders[folder].name &&
                    " · " + folders[folder].directory}
                </>
              )
            }
            actions={
              <div className="actions">
                <Button icon={FolderPlus} onClick={() => setDialog("folder")}>
                  Новая папка
                </Button>
                <Button icon={FilePlus2} className="cta" onClick={() => setDialog("document")}>
                  Добавить документ
                </Button>
              </div>
            }
          />
          {children.length + files.length === 0 ? (
            <p className="empty">Папка пуста.</p>
          ) : (
            <div className="stack">
              {children.map((id) => (
                <Button key={id} icon={Folder} className="treeitem" onClick={() => openFolder(id)}>
                  {folders[id].name}
                </Button>
              ))}
              {files.map((d) => (
                <Button key={d.id} icon={FileText} className="treeitem" onClick={() => openDoc(d)}>
                  {d.name}
                </Button>
              ))}
            </div>
          )}
        </>
      )}
      {dialog === "project" && (
        <ImportProject folders={folders} onImport={importProject} onClose={() => setDialog(null)} />
      )}
      {(dialog === "folder" || dialog === "document") && (
        <AddEntry
          kind={dialog}
          folder={folder}
          folders={folders}
          path={path}
          rootOf={rootOf}
          onAdd={addEntry}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "delete" && document && (
        <Dialog title="Удалить документ?" onClose={() => setDialog(null)}>
          <p>«{document.name}» будет удалён из базы знаний.</p>
          <div className="actions">
            <Button onClick={() => setDialog(null)}>Отмена</Button>
            <Button
              className="btn danger"
              onClick={() => {
                setDocs((prev) => prev.filter((d) => d.id !== document.id));
                openFolder(document.folder);
                setDialog(null);
              }}
            >
              Удалить
            </Button>
          </div>
        </Dialog>
      )}
    </Section>
  );
}
