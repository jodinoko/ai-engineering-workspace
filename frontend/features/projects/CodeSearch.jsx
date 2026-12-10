import { useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { Button } from "../../components/ui";
import { request } from "../../lib/request";

function post(body, action, signal) {
  return { method: "POST", body: JSON.stringify(body), signal, headers: {
    "Content-Type": "application/json", "X-Workspace-Action": action,
  } };
}

function wait(signal) {
  return new Promise((resolve) => {
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    const timer = setTimeout(done, 1800);
    signal.addEventListener("abort", done, { once: true });
  });
}

function Answer({ result, onOpen }) {
  if (!result.answer) return "В этом коммите не найдено подходящих фрагментов кода.";
  return result.answer.split(/(\[S\d+\])/).map((part, i) => {
    const number = Number(/^\[S(\d+)\]$/.exec(part)?.[1]);
    const hit = result.sources.includes(number) && result.hits[number - 1];
    return hit ? <Button key={i} className="link code-citation" title={`${hit.path}:${hit.line_start}`}
      onClick={() => onOpen({ sha: result.sha, path: hit.path, line: hit.line_start })}>[{number}]</Button> : part;
  });
}

function externalModel(snapshot) {
  const model = snapshot.answer_model;
  return model?.provider !== "ollama" ? model?.model ?? null : null;
}

function clearIfModelChanged(setApproved, revision, name) {
  setApproved((previous) => previous?.revision === revision && previous.name !== name ? null : previous);
}

export default function ProjectChat({ projectId, branch, sha, modelRevision, approved, setApproved, onOpen }) {
  const url = `/api/projects/${projectId}/code`;
  const revision = { branch, sha };
  const index = `${url}/index?${new URLSearchParams(revision)}`;
  const [query, setQuery] = useState("");
  const [turns, setTurns] = useState([]);
  const [status, setStatus] = useState("");
  const [model, setModel] = useState(null);
  const [confirmation, setConfirmation] = useState("");
  const requiredModel = model?.revision === modelRevision ? model.name : null;
  const approvedModel = approved?.revision === modelRevision ? approved.name : null;
  const pending = useRef(null);
  const messages = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    // Read the assignment so the checkbox is visible before sending. This GET never queues indexing.
    request(index, { signal: controller.signal }).then((snapshot) => {
      if (!controller.signal.aborted && !pending.current) {
        const name = externalModel(snapshot);
        setModel({ revision: modelRevision, name });
        clearIfModelChanged(setApproved, modelRevision, name);
      }
    }).catch(() => {
      // Sending checks the model again and displays any request error.
    });
    return () => controller.abort();
  }, [index, modelRevision, setApproved]);
  useEffect(() => {
    const node = messages.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [turns, status]);

  async function send(event) {
    event.preventDefault();
    const question = query.trim();
    if (!question || pending.current || (requiredModel && approvedModel !== requiredModel)) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    setStatus("Проверяем индекс коммита…");
    setConfirmation("");
    let added = false;
    function finish(update) {
      if (!signal.aborted) setTurns((previous) => [...(added ? previous.slice(0, -1) : previous), { question, ...update }]);
    }
    let consent = approvedModel;
    function checkModel(snapshot) {
      const name = externalModel(snapshot);
      setModel({ revision: modelRevision, name });
      if (name !== consent) {
        consent = null;
        clearIfModelChanged(setApproved, modelRevision, name);
      }
      if (!name || name === consent) return true;
      setConfirmation("Подтвердите отправку в указанную модель и нажмите «Отправить» ещё раз.");
      return false;
    }
    try {
      let snapshot = await request(index, { signal });
      if (signal.aborted || !checkModel(snapshot)) return;
      setQuery("");
      setTurns((previous) => [...previous, { question }]);
      added = true;
      if (["missing", "failed"].includes(snapshot.status)) {
        snapshot = await request(`${url}/index`, post(revision, "index-code", signal));
      }
      while (["queued", "indexing"].includes(snapshot.status) && !signal.aborted) {
        setStatus(snapshot.status === "queued" ? "Индексация в очереди…" : "Индексируется код. Ответ появится автоматически…");
        await wait(signal);
        if (signal.aborted) return;
        snapshot = await request(index, { signal });
        if (signal.aborted) return;
        if (!checkModel(snapshot)) {
          setTurns((previous) => previous.slice(0, -1));
          setQuery(question);
          return;
        }
      }
      if (snapshot.status !== "done") throw new Error(snapshot.error || "Не удалось подготовить индекс этого коммита.");
      setStatus("Ищем фрагменты и готовим ответ…");
      const result = await request(`${url}/search`, post({
        ...revision, query: question, answer: true, allow_external_model: consent,
      }, "ask-code", signal));
      finish({ result });
    } catch (error) {
      finish({ error: error.message });
      if (!signal.aborted && !added) setQuery("");
    } finally {
      pending.current = null;
      if (!signal.aborted) setStatus("");
    }
  }
  return <aside className="panel project-chat" aria-label="Чат проекта">
    <div className="panelhead"><h3>Чат проекта</h3></div>
    <div className="project-messages stack" ref={messages} role="log" aria-label="Сообщения">
      {!turns.length && <p className="meta">Задайте вопрос о коде выбранной ветки. Чат не сохраняется.</p>}
      {turns.map((turn, i) => <div key={i} className="stack">
        <p className="project-question">{turn.question}</p>
        {turn.result && <p className="code-answer"><Answer result={turn.result} onOpen={onOpen} /></p>}
        {turn.error && <div className="stack"><p className="danger">{turn.error}</p>
          <div><Button onClick={() => setQuery(turn.question)}>Вернуть вопрос</Button></div></div>}
      </div>)}
      {status && <p className="meta" role="status">{status}</p>}
    </div>
    <form className="project-composer" onSubmit={send}>
      <textarea aria-label="Вопрос по коду" placeholder="Вопрос по коду…" rows={2} maxLength={2000}
        value={query} disabled={!!status} onChange={(e) => setQuery(e.target.value)} />
      {requiredModel && <label className="code-consent">
        <input type="checkbox" checked={approvedModel === requiredModel} disabled={!!status}
          onChange={(e) => {
            setApproved(e.target.checked ? { revision: modelRevision, name: requiredModel } : null);
            setConfirmation("");
          }} />
        <span>Разрешаю отправлять вопросы и найденные фрагменты кода этого проекта во внешнюю модель <strong>{requiredModel}</strong> до закрытия проекта или смены модели.</span>
      </label>}
      {confirmation && <p className="meta" role="status">{confirmation}</p>}
      <button type="submit" className="cta" disabled={!query.trim() || !!status || (!!requiredModel && approvedModel !== requiredModel)}><Send aria-hidden="true" /> Отправить</button>
    </form>
  </aside>;
}
