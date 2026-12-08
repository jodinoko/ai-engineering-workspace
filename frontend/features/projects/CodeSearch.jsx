import { useEffect, useRef, useState } from "react";
import { Code2, Database, RotateCw, Search } from "lucide-react";
import { Button } from "../../components/ui";
import { request } from "../../lib/request";

const statusLabels = {
  missing: "Этот коммит ещё не проиндексирован",
  queued: "Индексация в очереди",
  indexing: "Идёт индексация…",
  done: "Индекс готов",
  failed: "Не удалось проиндексировать код",
};
const inProgress = (status) => status === "queued" || status === "indexing";
const post = (body, headers = {}, signal) => ({
  method: "POST", body: JSON.stringify(body), signal, headers: { "Content-Type": "application/json", ...headers },
});

function CodeResults({ result }) {
  const [opened, setOpened] = useState(null);
  const selected = useRef(null);
  useEffect(() => {
    if (opened) {
      selected.current?.focus({ preventScroll: true });
      selected.current?.scrollIntoView({ block: "nearest" });
    }
  }, [opened]);
  if (!result.hits.length) return <p className="empty">В этом коммите не найдено подходящих фрагментов.</p>;

  const answer = result.answer?.split(/(\[S\d+\])/).map((part, i) => {
    const number = /^\[S(\d+)\]$/.exec(part)?.[1];
    return number && result.sources.includes(Number(number))
      ? <Button key={i} className="link code-citation" title={`Открыть фрагмент ${number}`}
          onClick={() => setOpened(Number(number))}>[{number}]</Button>
      : part;
  });
  return <div className="stack">
    {answer && <section className="panel" aria-label="Ответ по коду">
      <div className="panelhead"><h3>Ответ по коду</h3><span className="meta">{result.model}</span></div>
      <p className="issue code-answer">{answer}</p>
      {result.sources.length > 0 && <div className="issue row code-used">
        <span className="meta">Источники ответа</span>
        {[...new Set(result.sources)].map((number) => <Button key={number} className="link"
          onClick={() => setOpened(number)} title={result.hits[number - 1].path}>[{number}]</Button>)}
      </div>}
    </section>}
    <section className="stack" aria-label="Найденные фрагменты кода">
      <div className="sectionhead"><h3>Фрагменты коммита</h3><code className="meta" title={result.sha}>{result.sha.slice(0, 9)}</code></div>
      {result.hits.map((hit, i) => {
        const number = i + 1;
        return <div key={number} className="panel">
          <Button className="review-file-head" icon={Code2} aria-expanded={number === opened}
            onClick={() => setOpened(number === opened ? null : number)}>
            <code>[{number}] {hit.path}:{hit.line_start}–{hit.line_end}</code>
          </Button>
          {number === opened && <div ref={selected} tabIndex={-1} role="region" className="review-patch code-fragment"
            aria-label={`${hit.path}: строки ${hit.line_start}–${hit.line_end}`}>
            {hit.code.split("\n").map((line, offset) => <div key={offset} className="review-line">
              <span>{hit.line_start + offset}</span><code>{line || " "}</code>
            </div>)}
          </div>}
        </div>;
      })}
    </section>
  </div>;
}

export default function CodeSearch({ projectId, branch, active }) {
  const url = `/api/projects/${projectId}/code`;
  const [snapshot, setSnapshot] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [statusError, setStatusError] = useState(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [allowedModel, setAllowedModel] = useState(null);
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let timer;
    async function load() {
      setStatusError(null);
      try {
        const data = await request(`${url}/index?${new URLSearchParams({ branch })}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setSnapshot(data);
        if (inProgress(data.status)) timer = setTimeout(load, 2000);
      } catch (e) {
        if (!controller.signal.aborted) setStatusError(e.message);
      }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [url, branch, active, refresh]);

  function update() {
    setSnapshot(null);
    setStatusError(null);
    setResult(null);
    setError(null);
    setAllowedModel(null);
    setRefresh((n) => n + 1);
  }

  async function act(kind) {
    if (!snapshot || busy || statusError) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(kind);
    setError(null);
    setResult(null);
    try {
      const revision = { branch, sha: snapshot.sha };
      if (kind === "index") {
        const data = await request(`${url}/index`, post(revision, { "X-Workspace-Action": "index-code" }, controller.signal));
        if (!controller.signal.aborted) {
          setSnapshot({ ...snapshot, ...data });
          setRefresh((n) => n + 1);
        }
      } else {
        const data = await request(`${url}/search`, post({
          ...revision, query: query.trim(), answer: kind === "answer",
          allow_external_model: kind === "answer" ? allowedModel : null,
        }, {}, controller.signal));
        if (!controller.signal.aborted) setResult(data);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message);
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  }

  const externalModel = snapshot?.answer_model?.provider !== "ollama" ? snapshot?.answer_model?.model : null;
  const canSearch = snapshot?.status === "done" && snapshot.chunks > 0 && !statusError && !busy && query.trim();
  return <section className="stack" aria-label="Поиск по исходному коду">
    <div className="panel">
      <div className="panelhead"><Database /><h3>Индекс кода выбранной ветки</h3></div>
      <div className="issue stack">
        {statusError ? <p className="danger" role="alert">{statusError}</p> :
          <p role="status">{snapshot ? statusLabels[snapshot.status] : "Проверяем состояние индекса…"}</p>}
        {snapshot && !statusError && <p className="meta">
          Коммит <code title={snapshot.sha}>{snapshot.sha.slice(0, 9)}</code>
          {snapshot.status === "done" && ` · файлов ${snapshot.files} · фрагментов ${snapshot.chunks} · пропущено файлов ${snapshot.skipped}`}
        </p>}
        {snapshot?.error && !statusError && <p className="danger" role="alert">{snapshot.error}</p>}
        {snapshot?.status === "done" && !snapshot.chunks && <p className="meta">В коммите нет поддерживаемых текстовых исходников.</p>}
        <div className="row review-actions">
          {snapshot && ["missing", "failed"].includes(snapshot.status) && <Button className="cta" icon={Database}
            onClick={() => act("index")} disabled={!!busy || !!statusError}>
            {busy === "index" ? "Запуск…" : snapshot.status === "failed" ? "Повторить индексацию" : "Проиндексировать коммит"}
          </Button>}
          <Button icon={RotateCw} onClick={update} disabled={!!busy}>Обновить состояние</Button>
        </div>
      </div>
    </div>
    {snapshot?.status === "done" && snapshot.chunks > 0 && <form className="stack code-query"
      onSubmit={(e) => { e.preventDefault(); if (canSearch) act("search"); }}>
      <label className="field">Что найти в коде?
        <input type="text" value={query} maxLength={2000} onChange={(e) => setQuery(e.target.value)}
          placeholder="Имя функции или вопрос о поведении кода" />
      </label>
      {externalModel && <label className="code-consent">
        <input type="checkbox" checked={allowedModel === externalModel}
          onChange={(e) => setAllowedModel(e.target.checked ? externalModel : null)} />
        <span>Разрешаю отправить вопрос и найденные фрагменты модели <strong>{externalModel}</strong>{" "}
          для ответа по коду. Обычный поиск остаётся локальным.</span>
      </label>}
      <div className="row review-actions">
        <button type="submit" className="btn" disabled={!canSearch}><Search aria-hidden="true" />Найти фрагменты</button>
        <Button className="cta" onClick={() => act("answer")}
          disabled={!canSearch || !snapshot.answer_model || (externalModel && allowedModel !== externalModel)}>Ответить по коду</Button>
      </div>
      {(busy === "search" || busy === "answer") && <p className="meta" role="status">
        {busy === "search" ? "Ищем фрагменты…" : "Ищем фрагменты и готовим ответ…"}
      </p>}
    </form>}
    {error && <p className="danger" role="alert">{error}</p>}
    {result && snapshot?.sha === result.sha && !statusError && <CodeResults result={result} />}
  </section>;
}
