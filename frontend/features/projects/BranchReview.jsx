import { useEffect, useRef, useState } from "react";
import { Button, Dialog, FormActions } from "../../components/ui";
import { request } from "../../lib/request";
import BranchDiff from "./BranchDiff";
import ReviewDraft from "./ReviewDraft";
import { branchRef, defaultBase, documentKey, isRunning, refLabel, stageLabels } from "./reviewData";

const pollDraft = (draft) => isRunning(draft.status);
const pollHistory = (runs) => runs.some(pollDraft);

export function useResource(url, active = true, shouldPoll, refresh = 0) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!active || !url) return;
    const controller = new AbortController();
    let timer;
    async function load() {
      try {
        const data = await request(url, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setState({ url, revision, refresh, data });
        if (shouldPoll?.(data)) timer = setTimeout(load, 2000);
      } catch (error) {
        if (!controller.signal.aborted) setState({ url, revision, refresh, error: error.message });
      }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [url, revision, refresh, active, shouldPoll]);
  return {
    ...(state?.url === url && state.revision === revision && state.refresh === refresh ? state : null),
    retry: () => setRevision((n) => n + 1),
  };
}

export function RequestError({ resource }) {
  return resource.error && <p className="danger" role="alert">
    {resource.error} <Button onClick={resource.retry}>Повторить</Button>
  </p>;
}

export function ReviewLaunch({ projectId, branches, branch, onClose, onStarted, refresh }) {
  const projectUrl = `/api/projects/${projectId}`;
  const head = branchRef(branch);
  const bases = branches.filter((b) => branchRef(b) !== head);
  const [base, setBase] = useState(() => defaultBase(bases));
  const [focus, setFocus] = useState("");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");
  const launch = useRef(null);
  const query = new URLSearchParams({ base, head });
  const comparison = useResource(base && `${projectUrl}/diff?${query}`, true, undefined, refresh);
  const settings = useResource("/api/settings/guidelines");
  const diff = comparison.data;
  const documents = settings.data?.documents;
  const stale = diff && diff.head_sha !== branch.sha;
  const canStart = !!diff?.files.length && !!documents && !stale;
  async function start(event) {
    event.preventDefault();
    if (!canStart || starting) return;
    const input = { base, head, base_sha: diff.base_sha, head_sha: diff.head_sha, documents, focus: focus.trim() };
    const signature = JSON.stringify(input);
    setStartError("");
    setStarting(true);
    try {
      if (launch.current?.signature !== signature) launch.current = { signature, id: crypto.randomUUID() };
      const created = await request(`${projectUrl}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Workspace-Action": "start-review" },
        body: JSON.stringify({ ...input, id: launch.current.id }),
      });
      onStarted(created.id);
    } catch (error) {
      setStartError(error.message);
      setStarting(false);
    }
  }
  const close = () => { if (!starting) onClose(); };
  return <Dialog title="Запустить ревью" onClose={close}>
    {!base ? <p className="empty">Для сравнения нужна ещё одна ветка.</p> : <form className="stack" onSubmit={start}>
      <p>Рабочая ветка: <strong>{refLabel(head)}</strong> · <code>{branch.sha.slice(0, 9)}</code></p>
      <label className="field">Базовая ветка
        <select value={base} disabled={starting} onChange={(e) => { setBase(e.target.value); setStartError(""); }}>
          {bases.map((b) => <option key={branchRef(b)} value={branchRef(b)}>
            {b.name}{b.remote ? " · удалённая" : " · локальная"}
          </option>)}
        </select>
      </label>
      <div className="stack">
        <strong>Общие гайдлайны</strong>
        <RequestError resource={settings} />
        {documents ? (documents.length ? <ul className="review-doc-list">
          {documents.map((doc) => <li key={documentKey(doc)}>{doc.path}</li>)}
        </ul> : <p className="meta">Не выбраны. Ревью будет только по коду.</p>) :
          !settings.error && <p className="meta" role="status">Загрузка гайдлайнов…</p>}
      </div>
      <label className="field">Что проверить? <span className="meta">Необязательно. Это акцент, а не ограничение области ревью.</span>
        <textarea value={focus} disabled={starting} maxLength={500} rows={3}
          onChange={(e) => setFocus(e.target.value)} placeholder="Например, обработку ошибок" />
      </label>
      <RequestError resource={comparison} />
      {stale ? <p className="danger" role="alert">Рабочая ветка изменилась. Закройте форму и обновите проект.</p> : diff ?
        <details className="project-comparison"><summary>Сравнение веток · файлов {diff.files.length}</summary>
          <BranchDiff key={`${diff.base_sha}:${diff.head_sha}`} diff={diff} />
        </details> : !comparison.error && <p className="meta" role="status">Загрузка сравнения…</p>}
      {startError && <p className="danger" role="alert">{startError}</p>}
      <FormActions onClose={close} disabled={!canStart || starting}>{starting ? "Запуск…" : "Запустить ревью"}</FormActions>
    </form>}
  </Dialog>;
}

export default function BranchReview({ projectId, branches, active, draftId, setDraftId, onOpenFile, refresh }) {
  const [filter, setFilter] = useState("");
  const projectUrl = `/api/projects/${projectId}`;
  const query = filter ? `?${new URLSearchParams({ branch: filter })}` : "";
  const history = useResource(`${projectUrl}/reviews${query}`, active && !draftId, pollHistory, refresh);
  const draft = useResource(draftId && `${projectUrl}/reviews/${draftId}`, active, pollDraft);
  const filters = [...new Set([...branches.map(branchRef), ...(filter ? [filter] : [])])];
  if (draftId) {
    const back = () => { history.retry(); setDraftId(null); };
    return <section className="stack" aria-label="Результат ревью">
      <div><Button onClick={back}>К истории ревью</Button></div>
      <RequestError resource={draft} />
      {draft.data ? <ReviewDraft key={draftId} draft={draft.data} onBack={back} onOpenFile={onOpenFile} /> :
        !draft.error && <p className="meta" role="status">Загрузка ревью…</p>}
    </section>;
  }
  return <section className="panel" aria-label="История ревью">
    <div className="panelhead"><h3>История ревью</h3></div>
    <div className="issue stack">
      <label className="field">Фильтр по ветке
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">Все ветки</option>
          {filters.map((ref) => <option key={ref} value={ref}>{refLabel(ref)}</option>)}
        </select>
      </label>
      <RequestError resource={history} />
      {history.data?.length ? history.data.map((run) => <Button key={run.id} className="review-history-item project-run"
        onClick={() => setDraftId(run.id)}>
        <strong>{refLabel(run.base)} → {refLabel(run.head)}</strong>
        <span className="meta">{new Date(run.created_at).toLocaleString("ru-RU")} · <code title={run.head_sha}>{run.head_sha.slice(0, 9)}</code></span>
        <span>{stageLabels[run.status]}{run.status === "done" ? ` · подтверждено ${run.confirmed_count}` :
          run.findings_count ? ` · замечаний ${run.findings_count}` : ""}</span>
        {run.focus && <span className="meta">Акцент: {run.focus}</span>}
      </Button>) : !history.error && <p className="meta" role="status">
        {history.data ? "Нет ревью для выбранного фильтра." : "Загрузка истории…"}
      </p>}
    </div>
  </section>;
}
