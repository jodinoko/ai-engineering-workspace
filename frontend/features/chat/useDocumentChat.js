import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "../../lib/request";
import { allKnowledge, knowledgeScope } from "./Chat";

const url = "/api/knowledge/chats";

export default function useDocumentChat(activeScope) {
  const [sessions, setSessions] = useState({});
  const [selectedByScope, setSelectedByScope] = useState({});
  const [listError, setListError] = useState("");
  const [revision, setRevision] = useState(0);
  const sending = useRef(new Set());
  const reload = () => setRevision((n) => n + 1);

  useEffect(() => {
    const controller = new AbortController();
    async function loadList() {
      try {
        const rows = await request(url, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const defaults = {};
        const saved = rows.map((row) => {
          const s = row.scope;
          const scope = s ? knowledgeScope({ id: s.source_id, name: row.source_name }, s.path, s.kind) : allKnowledge;
          defaults[scope.id] ??= row.id;
          return { id: row.id, scope, title: row.title, updatedAt: Date.parse(row.updated_at) };
        });
        setSessions((prev) => {
          const next = { ...prev };
          for (const item of saved) {
            const local = prev[item.id];
            next[item.id] = { text: "", turns: [], ...local, ...item, saved: true };
          }
          return next;
        });
        setSelectedByScope((prev) => ({ ...defaults, ...prev }));
        setListError("");
      } catch (e) {
        if (!controller.signal.aborted) setListError(e.message);
      }
    }
    loadList();
    window.addEventListener("focus", loadList);
    return () => { controller.abort(); window.removeEventListener("focus", loadList); };
  }, [revision]);

  const activeId = activeScope && selectedByScope[activeScope.id];
  const saved = sessions[activeId]?.saved;
  const sendingHere = sessions[activeId]?.pending;
  useEffect(() => {
    if (!activeId || !saved || sendingHere) return;
    const controller = new AbortController();
    let timer;
    async function loadTurns() {
      try {
        const { turns } = await request(url + "/" + activeId, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setSessions((prev) => ({ ...prev, [activeId]: { ...prev[activeId], turns, loadError: "" } }));
        if (turns.some((turn) => turn.pending)) timer = setTimeout(loadTurns, 1500);
      } catch (e) {
        if (!controller.signal.aborted) {
          setSessions((prev) => ({ ...prev, [activeId]: { ...prev[activeId], loadError: e.message } }));
        }
      }
    }
    loadTurns();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [activeId, saved, sendingHere, revision]);

  function currentId(scope) {
    return selectedByScope[scope.id];
  }
  const select = useCallback((scope, id) => {
    setSelectedByScope((prev) => ({ ...prev, [scope.id]: id }));
  }, []);
  function start(scope) {
    const id = crypto.randomUUID();
    select(scope, id);
    return id;
  }
  function update(id, scope, change) {
    setSessions((prev) => {
      const session = prev[id] ?? { scope, text: "", turns: [], updatedAt: Date.now() };
      const current = change(session);
      const next = { ...prev, [id]: current };
      if (!current.text && !current.saved && !current.pending && !current.turns.length) delete next[id];
      return next;
    });
  }
  function edit(scope, text) {
    const id = currentId(scope) ?? start(scope);
    update(id, scope, (s) => ({ ...s, text, retryId: null, error: "" }));
  }
  async function send(scope, retryTurn) {
    const id = currentId(scope);
    const session = sessions[id];
    const question = retryTurn?.question ?? session?.text.trim();
    if (!question || sending.current.has(id)) return;
    const turnId = retryTurn?.id ?? session.retryId ?? crypto.randomUUID();
    sending.current.add(id);
    update(id, scope, (s) => ({ ...s, pending: true, error: "" }));
    try {
      const turn = await request(url + "/" + id + "/turns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: turnId, question,
          scope: scope.kind === "all" ? null : { source_id: scope.sourceId, kind: scope.kind, path: scope.path },
        }),
      });
      update(id, scope, (s) => ({
        ...s, saved: true, pending: false, text: retryTurn && s.retryId !== turnId ? s.text : "",
        retryId: null, title: s.title || question, updatedAt: Date.now(),
        turns: s.turns.some((t) => t.id === turnId) ? s.turns.map((t) => t.id === turnId ? turn : t) : [...s.turns, turn],
      }));
    } catch (e) {
      update(id, scope, (s) => ({ ...s, pending: false, retryId: retryTurn ? s.retryId : turnId, error: e.message }));
      reload();
    } finally {
      sending.current.delete(id);
    }
  }
  return { sessions, currentId, select, start, edit, send, listError, reload };
}
