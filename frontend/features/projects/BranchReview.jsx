import { useEffect, useRef, useState } from "react";
import { BookOpen, GitCompare, RotateCw } from "lucide-react";
import { Button } from "../../components/ui";
import { request } from "../../lib/request";
import BranchDiff from "./BranchDiff";
import GuidelinePicker from "./GuidelinePicker";
import ReviewDraft from "./ReviewDraft";
import { branchRef, defaultBase, documentKey, isRunning, stageLabels } from "./reviewData";

const pollDraft = (draft) => isRunning(draft.status);
const pollHistory = (runs) => runs.some(pollDraft);

function useResource(url, active, shouldPoll) {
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
        setState({ url, revision, data });
        if (shouldPoll?.(data)) timer = setTimeout(load, 2000);
      } catch (error) {
        if (!controller.signal.aborted) {
          setState((prev) => ({
            url, revision, error: error.message,
            data: prev?.url === url && prev.revision === revision ? prev.data : undefined,
          }));
        }
      }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [url, revision, active, shouldPoll]);
  return {
    ...(state?.url === url && state.revision === revision ? state : null),
    revision,
    refresh: () => setRevision((n) => n + 1),
  };
}

function RequestError({ resource }) {
  return resource.error && <p className="danger" role="alert">
    {resource.error} <Button onClick={resource.refresh}>Повторить</Button>
  </p>;
}

function Comparison({ projectUrl, base, head, active, documents }) {
  const query = new URLSearchParams({ base, head });
  const [draftId, setDraftId] = useState(null);
  const comparison = useResource(`${projectUrl}/diff?${query}`, active && !draftId);
  const history = useResource(`${projectUrl}/reviews?${query}`, active && !draftId, pollHistory);
  const draft = useResource(draftId && `${projectUrl}/reviews/${draftId}`, active, pollDraft);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState(null);
  const launch = useRef(null);
  const diff = comparison.data;
  const canStart = !!diff?.files.length && documents !== undefined && !comparison.error;
  const input = canStart ? { base, head, base_sha: diff.base_sha, head_sha: diff.head_sha, documents } : null;
  const signature = input && JSON.stringify(input);

  async function start() {
    if (!input || starting) return;
    setStartError(null);
    setStarting(true);
    try {
      if (launch.current?.signature !== signature) launch.current = { signature, id: crypto.randomUUID() };
      const created = await request(`${projectUrl}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Workspace-Action": "start-review" },
        body: JSON.stringify({ ...input, id: launch.current.id }),
      });
      launch.current = null;
      setDraftId(created.id);
    } catch (error) {
      setStartError({ signature, message: error.message });
    } finally {
      setStarting(false);
    }
  }

  if (draftId) {
    const back = () => setDraftId(null);
    return <section className="stack" aria-label="Черновик ревью">
      <div><Button onClick={back}>К сравнению и истории</Button></div>
      <RequestError resource={draft} />
      {draft.data ? <ReviewDraft key={draftId} draft={draft.data} onBack={back} /> :
        !draft.error && <p className="meta" role="status">Загрузка черновика…</p>}
    </section>;
  }

  return <div className="stack">
    <div className="row review-actions">
      <Button icon={RotateCw} onClick={() => { setStartError(null); comparison.refresh(); }} disabled={starting}>
        Обновить сравнение
      </Button>
      <Button className="cta" icon={GitCompare} disabled={!canStart || starting} onClick={start}>
        {starting ? "Запуск…" : "Запустить ревью"}
      </Button>
    </div>
    {canStart && <p className="meta">Если выбрана внешняя модель, ей будут переданы фрагменты кода и выбранных гайдлайнов, нужные для ревью.</p>}
    {startError && startError.signature === signature && <p className="danger" role="alert">{startError.message}</p>}
    <RequestError resource={comparison} />
    {diff ? <>
      <code className="meta" title={`${diff.base_sha} → ${diff.head_sha} · общий предок ${diff.merge_base}`}>
        {diff.base_sha.slice(0, 9)} → {diff.head_sha.slice(0, 9)} · общий предок {diff.merge_base.slice(0, 9)}
      </code>
      <BranchDiff key={comparison.revision} diff={diff} />
    </> : !comparison.error && <p className="empty" role="status">Загрузка сравнения…</p>}
    <section className="panel" aria-label="История ревью">
      <div className="panelhead"><h3>История ревью</h3></div>
      <div className="issue stack">
        <RequestError resource={history} />
        {history.data?.length ? history.data.map((run) => <Button key={run.id} className="review-history-item"
          disabled={starting} onClick={() => setDraftId(run.id)}>
          <span>{new Date(run.created_at).toLocaleString("ru-RU")}</span>
          <code>{run.head_sha.slice(0, 9)}</code>
          <span className="meta">{stageLabels[run.status]}</span>
        </Button>) : !history.error && <span className="meta" role="status">
          {history.data ? "Для этой пары веток ещё нет ревью." : "Загрузка истории…"}
        </span>}
      </div>
    </section>
  </div>;
}

export default function BranchReview({ projectId, branches, branch, active }) {
  const projectUrl = `/api/projects/${projectId}`;
  const head = branchRef(branch);
  const bases = branches.filter((b) => branchRef(b) !== head);
  const [selectedBase, setSelectedBase] = useState("");
  const base = bases.some((b) => branchRef(b) === selectedBase) ? selectedBase : defaultBase(bases);
  const [picker, setPicker] = useState(false);
  const [saved, setSaved] = useState(null);
  const guidelines = useResource(`${projectUrl}/guidelines`, active);
  const documents = saved ?? guidelines.data?.documents;
  if (!base) return <p className="empty">Для сравнения нужна ещё одна ветка.</p>;

  return <div className="stack review-workspace">
    <label className="field review-base">Базовая ветка
      <select value={base} onChange={(event) => setSelectedBase(event.target.value)}>
        {bases.map((b) => <option key={branchRef(b)} value={branchRef(b)}>
          {b.name}{b.remote ? " · удалённая" : " · локальная"}
        </option>)}
      </select>
    </label>
    <section className="panel" aria-label="Гайдлайны проекта">
      <div className="panelhead"><BookOpen /><h3>Гайдлайны проекта</h3></div>
      <div className="issue stack">
        {!saved && <RequestError resource={guidelines} />}
        {documents === undefined ? !guidelines.error && <p className="meta" role="status">Загрузка гайдлайнов…</p> : <>
          {documents.length ? <ul className="review-doc-list">
            {documents.map((doc) => <li key={documentKey(doc)}>{doc.path}</li>)}
          </ul> : <p className="meta">Без гайдлайнов: только ревью кода.</p>}
          <div><Button onClick={() => setPicker(true)}>Выбрать гайдлайны</Button></div>
        </>}
      </div>
    </section>
    <Comparison key={base} projectUrl={projectUrl} base={base} head={head} active={active} documents={documents} />
    {picker && <GuidelinePicker projectUrl={projectUrl} documents={documents} onClose={() => setPicker(false)}
      onSaved={(value) => { setSaved(value); setPicker(false); }} />}
  </div>;
}
