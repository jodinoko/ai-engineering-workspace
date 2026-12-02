import { useRef, useState } from "react";
import { request } from "../../lib/request";

export default function useDocumentChat() {
  const [sessions, setSessions] = useState({});
  const [selectedByScope, setSelectedByScope] = useState({});
  const nextId = useRef(0);
  const sending = useRef(new Set());

  function currentId(scope) {
    return selectedByScope[scope.id] ?? scope.id;
  }
  function select(scope, id) {
    setSelectedByScope((previous) => ({ ...previous, [scope.id]: id }));
  }
  function start(scope) {
    select(scope, "chat-" + ++nextId.current);
  }
  function update(id, scope, change) {
    setSessions((previous) => {
      const session = previous[id] ?? { scope, text: "", turns: [] };
      const current = change(session);
      const next = { ...previous, [id]: current };
      if (!current.text && !current.turns.length && !current.pending) delete next[id];
      return next;
    });
  }
  function edit(scope, text) {
    update(currentId(scope), scope, (s) => ({ ...s, text, error: "" }));
  }
  async function send(scope) {
    const id = currentId(scope);
    const session = sessions[id];
    const question = session?.text.trim();
    if (!question || sending.current.has(id)) return;
    sending.current.add(id);
    update(id, scope, (s) => ({ ...s, pending: true, error: "" }));
    try {
      const reply = await request("/api/knowledge/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question,
          scope: scope.kind === "all" ? null : { source_id: scope.sourceId, kind: scope.kind, path: scope.path },
          history: session.turns.filter((turn) => turn.model).slice(-3).map((turn) => ({
            question: turn.question, answer: turn.answer.slice(0, 2000),
          })),
        }),
      });
      update(id, scope, (s) => ({ ...s, pending: false, text: "", turns: [...s.turns, { question, ...reply }] }));
    } catch (e) {
      update(id, scope, (s) => ({ ...s, pending: false, error: e.message }));
    } finally {
      sending.current.delete(id);
    }
  }
  return { sessions, currentId, select, start, edit, send };
}
