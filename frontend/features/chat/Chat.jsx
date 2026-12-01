import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Expand, FileText, Folder, MessagesSquare, X } from "lucide-react";
import { Button, Heading, Section } from "../../components/ui";
import { request } from "../../lib/request";
import { join, sourcesUrl } from "../knowledge/api";

export const allKnowledge = { id: "all", kind: "all", label: "Вся база знаний" };

export function knowledgeScope(source, path = "", kind = "folder") {
  return { id: JSON.stringify([source.id, kind, path]), kind, label: join(source.name, path) };
}

function Composer({ scope, drafts, onDraft, focus = false }) {
  const hint = useId();
  const input = useRef(null);
  useEffect(() => {
    if (focus) input.current?.focus({ preventScroll: true });
  }, [scope.id, focus]);
  return <div className="messagebar">
    <label className="field">Вопрос к модели
      <textarea ref={input} rows={3} value={drafts[scope.id]?.text ?? ""}
        onChange={(e) => onDraft(scope, e.target.value)} />
    </label>
    <div className="row">
      <small id={hint} className="meta">Отправка будет доступна после подключения RAG.</small>
      <button type="button" className="cta" disabled aria-describedby={hint}>Отправить</button>
    </div>
  </div>;
}

export function ChatPanel({ scope, drafts, onDraft, onExpand, onClose }) {
  const Icon = scope.kind === "document" ? FileText : Folder;
  return <aside id="knowledge-chat" className="knowledge-chat" aria-label="Чат по выбранному источнику"
    onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
    <header className="chat-panel-head">
      <h3><MessagesSquare />Чат</h3>
      <div className="actions">
        <Button icon={Expand} className="chat-tool" title="Развернуть" onClick={onExpand}>Развернуть</Button>
        <Button icon={X} className="chat-tool" title="Закрыть чат" aria-label="Закрыть чат" onClick={onClose} />
      </div>
    </header>
    <div className="chat-scope"><Icon /><span>{scope.label}</span></div>
    <Composer scope={scope} drafts={drafts} onDraft={onDraft} focus />
  </aside>;
}

export default function Chat({ scope, onSelect, drafts, onDraft, onBack, ...section }) {
  const [sources, setSources] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!section.active) return;
    const controller = new AbortController();
    request(sourcesUrl, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) { setSources(data); setError(""); }
    }).catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [section.active]);
  const options = [allKnowledge, ...sources.map((s) => knowledgeScope(s))];
  if (!options.some((s) => s.id === scope.id)) options.push(scope);
  const items = Object.values(drafts);
  const sidebar = <>
    <p className="kicker">Черновики</p>
    {items.map(({ scope: s, text }) => <Button key={s.id} icon={s.kind === "document" ? FileText : BookOpen}
      className={"treeitem chat-draft" + (s.id === scope.id ? " pick" : "")}
      onClick={() => { onSelect(s); section.setMenu(false); }}>
      <span><strong>{text}</strong><small>{s.label}</small></span>
    </Button>)}
    {!items.length && <span className="meta">Пока нет черновиков</span>}
  </>;
  return <Section {...section} title="Чат" sidebar={sidebar}>
    <Heading title="Чат по документам" actions={onBack &&
      <Button icon={ArrowLeft} onClick={onBack}>{scope.kind === "document" ? "К документу" : "К папке"}</Button>} />
    <label className="field chat-source">Источник
      <select value={scope.id} onChange={(e) => onSelect(options.find((s) => s.id === e.target.value))}>
        {options.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select>
    </label>
    {error && <span className="meta" role="alert">{error}</span>}
    <Composer scope={scope} drafts={drafts} onDraft={onDraft} focus={Boolean(section.active && onBack)} />
  </Section>;
}
