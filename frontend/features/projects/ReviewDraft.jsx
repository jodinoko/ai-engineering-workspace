import { useState } from "react";
import { Activity, BookOpen, FileCode2 } from "lucide-react";
import { Badge, Button, Dialog } from "../../components/ui";
import BranchDiff from "./BranchDiff";
import { documentKey, refLabel, stageLabels } from "./reviewData";

function Citation({ citation, documents, onClose }) {
  const source = documents.find((doc) => doc.source_id === citation.source_id && doc.path === citation.path);
  return <Dialog title="Фрагмент гайдлайна" onClose={onClose}>
    <div className="stack review-snapshot">
      <strong>{[source?.source_name, citation.path].filter(Boolean).join(" / ")}</strong>
      <p className="meta">Фрагмент {citation.chunk + 1}{citation.page != null && " · стр. " + citation.page}</p>
      <code className="meta">Версия {citation.version}</code>
      <p className="docline fragment-text">{citation.text}</p>
    </div>
  </Dialog>;
}

function Timeline({ draft }) {
  const { status } = draft;
  const validatingFailed = status === "failed" && draft.failed_stage === "validating";
  const analysis = status === "reviewing" ? "В работе" : status === "queued" ? "Ожидает" :
    status === "failed" && !validatingFailed ? "Прервано" : "Готово";
  const validation = status === "validating" ? "В работе" : status === "done" ? "Готово" :
    validatingFailed ? "Прервано" : "Ожидает";
  return <section className="panel" aria-label="Ход ревью">
    <div className="panelhead" role="status"><Activity /><strong>Ход ревью · {stageLabels[status]}</strong></div>
    {[
      ["Анализ изменений", `${draft.reviewer_provider} · ${draft.reviewer}`, analysis],
      ["Проверка замечаний", `${draft.validator_provider} · ${draft.validator}`, validation],
    ].map(([label, model, stage]) => <div key={label} className="runstep">
      <div className="row"><strong>{label}</strong>
        <Badge color={stage === "Готово" ? "found" : stage === "В работе" ? "purple" : ""}>{stage}</Badge>
      </div>
      <code className="meta">{model}</code>
    </div>)}
  </section>;
}

export default function ReviewDraft({ draft, onBack, onOpenFile }) {
  const [citation, setCitation] = useState(null);
  const [location, setLocation] = useState(null);
  const docs = draft.documents || [];
  const findings = draft.findings || [];
  const confirmed = findings.filter((item) => item.verdict === "confirmed");
  const rejected = findings.filter((item) => item.verdict === "rejected");
  const preliminary = findings.filter((item) => !["confirmed", "rejected"].includes(item.verdict));
  function openFinding(item) {
    const file = draft.diff?.files.find((entry) => entry.path === item.path);
    const old = item.side === "old";
    const sha = old ? draft.diff?.merge_base : draft.head_sha;
    if (sha) onOpenFile({ sha, path: (old && file?.old_path) || item.path, line: item.line });
  }
  function renderFinding(item, index) {
    return <div className="issue" key={index}>
        <div className="row">
          <Badge color={item.verdict === "confirmed" ? "found" : item.verdict === "rejected" ? "" : "purple"}>
            {item.verdict === "confirmed" ? "Подтверждено" : item.verdict === "rejected" ? "Отклонено" : "Предварительное"}
          </Badge>
          <Button className="link" title="Открыть полный файл в сохранённой версии"
            onClick={() => openFinding(item)}>
            <code>{item.path}:{item.line} · {item.side === "old" ? "до" : "после"}</code>
          </Button>
          <Button className="link" onClick={() => setLocation((previous) => ({ ...item, revision: (previous?.revision || 0) + 1 }))}>В diff</Button>
        </div>
        <p>{item.message}</p>
        {item.reason && <p className="meta">Проверка модели · {item.reason}</p>}
        {item.citation && <Button className="cite" icon={BookOpen} onClick={() => setCitation(item.citation)}>
          {item.citation.path}{item.citation.page != null && " · стр. " + item.citation.page} · фрагмент {item.citation.chunk + 1}
        </Button>}
      </div>;
  }
  return <div className="stack review-draft">
    <div className="review-snapshot meta">
      <strong>{refLabel(draft.base)} → {refLabel(draft.head)}</strong>
      {draft.focus && <p>Что проверить: {draft.focus}</p>}
      <code title={draft.base_sha + " → " + draft.head_sha}>{draft.base_sha.slice(0, 9)} → {draft.head_sha.slice(0, 9)}</code>
      {docs.length ? <details><summary>Гайдлайны · {docs.length}</summary>
        {docs.map((doc) => <p key={documentKey(doc)}>{doc.source_name} / {doc.path} · <code>{doc.version}</code></p>)}
      </details> : <span>Без гайдлайнов</span>}
    </div>
    <Timeline draft={draft} />
    {draft.status === "failed" && <div className="panel issue" role="alert">
      <strong className="danger">Ревью прервано</strong><p>{draft.error}</p>
      <div><Button onClick={onBack}>Вернуться к запуску</Button></div>
    </div>}
    {(confirmed.length > 0 || draft.status === "done") && <section className="panel">
      <div className="panelhead"><FileCode2 /><h3>Подтверждённые замечания · {confirmed.length}</h3></div>
      {confirmed.length ? confirmed.map(renderFinding) : <p className="issue">Подтверждённых замечаний нет.</p>}
    </section>}
    {preliminary.length > 0 && <section className="panel">
      <div className="panelhead"><FileCode2 /><h3>Предварительные замечания · {preliminary.length}</h3></div>
      <p className="issue meta">Эти замечания ещё не получили вердикта валидатора.</p>
      {preliminary.map(renderFinding)}
    </section>}
    {rejected.length > 0 && <details className="panel review-rejected">
      <summary>Отклонённые замечания ({rejected.length})</summary>
      {rejected.map(renderFinding)}
    </details>}
    {draft.diff && <BranchDiff key={location?.revision || 0} diff={draft.diff} saved location={location} />}
    {citation && <Citation citation={citation} documents={docs} onClose={() => setCitation(null)} />}
  </div>;
}
