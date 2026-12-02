import { useEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Expand, FileText, Folder, MessagesSquare, SquarePen, X } from "lucide-react";
import { Button, Heading, Section } from "../../components/ui";
import { request } from "../../lib/request";
import { join, sourcesUrl } from "../knowledge/api";

export const allKnowledge = { id: "all", kind: "all", label: "Вся база знаний" };

export function knowledgeScope(source, path = "", kind = "folder") {
  return { id: JSON.stringify([source.id, kind, path]), sourceId: source.id, kind, path, label: join(source.name, path) };
}

function Composer({ scope, chat, focus = false }) {
  const sessionId = chat.currentId(scope);
  const session = chat.sessions[sessionId];
  const text = session?.text || "";
  const pending = session?.pending || session?.turns.some((turn) => turn.pending);
  const canSend = Boolean(text.trim()) && !pending;
  const input = useRef(null);
  const latest = useRef(null);
  useEffect(() => {
    if (focus) input.current?.focus({ preventScroll: true });
  }, [sessionId, focus]);
  useEffect(() => {
    if (latest.current?.getClientRects().length) latest.current.scrollIntoView({ block: "nearest" });
  }, [sessionId, session?.turns.length]);
  function handleKeyDown(event) {
    if (event.key !== "Enter" || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    event.preventDefault();
    if (canSend && !event.repeat) event.currentTarget.form.requestSubmit();
  }
  return <>
    {(chat.listError || session?.loadError) && <div role="alert" className="index-warning">
      {chat.listError || session.loadError} <Button onClick={chat.reload}>Повторить загрузку</Button>
    </div>}
    {session?.saved && !session.turns.length && !session.loadError && <span className="meta" role="status">Загружаем переписку…</span>}
    {!!session?.turns.length && <div className="chatlog" aria-label="Сообщения" role="log">
      {session.turns.map((turn, i) => <div className="stack" key={turn.id}>
        <div className="bubble mine" ref={i === session.turns.length - 1 ? latest : null}>{turn.question}</div>
        {turn.answer && <div className="bubble"><span className="meta">{turn.model || "База знаний"}</span><span>{turn.answer}</span></div>}
        {turn.error && <div className="actions"><span className="danger">{turn.error}</span>
          <Button disabled={pending} onClick={() => chat.send(scope, turn)}>Повторить запрос</Button>
        </div>}
        {!!turn.sources?.length && <details>
          <summary>Источники ({turn.sources.length})</summary>
          {turn.sources.map((hit, n) => <blockquote key={n}>
            <strong>[{n + 1}] {hit.path}</strong> · {hit.page ? "стр. " + hit.page : "фрагмент " + (hit.chunk + 1)}
            <p>{hit.text}</p>
          </blockquote>)}
        </details>}
        {turn.warnings?.map((message, n) => <span className="meta" key={n}>{message}</span>)}
      </div>)}
    </div>}
    <form className="messagebar" onSubmit={(event) => { event.preventDefault(); chat.send(scope); }}>
      <label className="field">Вопрос к модели
        <textarea ref={input} rows={3} maxLength={2000} value={text} readOnly={pending}
          enterKeyHint="enter" onKeyDown={handleKeyDown}
          onChange={(e) => chat.edit(scope, e.target.value)} />
      </label>
      <div className="row">
        <small className="meta" role="status">{pending ? "Готовим ответ…" : ""}</small>
        <button type="submit" className="cta" disabled={!canSend}>Отправить</button>
      </div>
      {session?.error && <span className="danger" role="alert">{session.error}</span>}
    </form>
  </>;
}

export function ChatPanel({ scope, chat, onExpand, onClose }) {
  const Icon = scope.kind === "document" ? FileText : Folder;
  return <aside id="knowledge-chat" className="knowledge-chat" aria-label="Чат по выбранному источнику"
    onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
    <header className="chat-panel-head">
      <h3><MessagesSquare />Чат</h3>
      <div className="actions">
        <Button icon={SquarePen} className="chat-tool" onClick={() => chat.start(scope)}>Новый чат</Button>
        <Button icon={Expand} className="chat-tool" title="Развернуть" onClick={onExpand}>Развернуть</Button>
        <Button icon={X} className="chat-tool" title="Закрыть чат" aria-label="Закрыть чат" onClick={onClose} />
      </div>
    </header>
    <div className="chat-scope"><Icon /><span>{scope.label}</span></div>
    <Composer scope={scope} chat={chat} focus />
  </aside>;
}

export default function Chat({ scope, onSelect, chat, onBack, ...section }) {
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
  const items = Object.entries(chat.sessions).sort(([, a], [, b]) => b.updatedAt - a.updatedAt);
  const sidebar = <>
    <p className="kicker">Диалоги</p>
    {items.map(([id, { scope: s, text, title }]) => <Button key={id} icon={s.kind === "document" ? FileText : BookOpen}
      className={"treeitem chat-draft" + (id === chat.currentId(scope) ? " pick" : "")}
      aria-current={id === chat.currentId(scope) ? "true" : undefined}
      onClick={() => { chat.select(s, id); onSelect(s); section.setMenu(false); }}>
      <span><strong>{title || text}</strong><small>{s.label}</small></span>
    </Button>)}
    {!items.length && <span className="meta">Пока нет диалогов</span>}
  </>;
  return <Section {...section} title="Чат" sidebar={sidebar}>
    <Heading title="Чат по документам" actions={<div className="actions">
      {onBack && <Button icon={ArrowLeft} onClick={onBack}>{scope.kind === "document" ? "К документу" : "К папке"}</Button>}
      <Button icon={SquarePen} onClick={() => chat.start(scope)}>Новый чат</Button>
    </div>} />
    <label className="field chat-source">Источник
      <select aria-label="Источник" value={scope.id} onChange={(e) => onSelect(options.find((s) => s.id === e.target.value))}>
        {options.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </select>
    </label>
    {error && <span className="meta" role="alert">{error}</span>}
    <Composer scope={scope} chat={chat} focus={section.active} />
  </Section>;
}
