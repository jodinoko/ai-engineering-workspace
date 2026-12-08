import { useState } from "react";
import { Activity, BookOpen, FileCode2 } from "lucide-react";
import { Badge, Button, Dialog } from "../../components/ui";
import BranchDiff from "./BranchDiff";
import { documentKey, stageLabels } from "./reviewData";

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

export default function ReviewDraft({ draft, onBack }) {
  const [citation, setCitation] = useState(null);
  const [location, setLocation] = useState(null);
  const docs = draft.documents || [];
  const findings = draft.findings || [];
  return <div className="stack review-draft">
    <div className="review-snapshot meta">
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
    {(findings.length > 0 || draft.status === "done") && <section className="panel">
      <div className="panelhead"><FileCode2 /><h3>Замечания · {findings.length}</h3></div>
      {!findings.length && <p className="issue">Замечаний не найдено.</p>}
      {findings.map((item, index) => <div className="issue" key={index}>
        <div className="row">
          <Badge color={item.verdict === "confirmed" ? "found" : item.verdict === "rejected" ? "" : "purple"}>
            {item.verdict === "confirmed" ? "Подтверждено" : item.verdict === "rejected" ? "Отклонено" : "Предварительное"}
          </Badge>
          <Button className="link" title="Открыть строку в сохранённых изменениях"
            onClick={() => setLocation({ ...item, revision: (location?.revision || 0) + 1 })}>
            <code>{item.path}:{item.line} · {item.side === "old" ? "до" : "после"}</code>
          </Button>
        </div>
        <p>{item.message}</p>
        {item.reason && <p className="meta">Проверка модели · {item.reason}</p>}
        {item.citation && <Button className="cite" icon={BookOpen} onClick={() => setCitation(item.citation)}>
          {item.citation.path}{item.citation.page != null && " · стр. " + item.citation.page} · фрагмент {item.citation.chunk + 1}
        </Button>}
      </div>)}
    </section>}
    {draft.diff && <BranchDiff key={location?.revision || 0} diff={draft.diff} saved location={location} />}
    {citation && <Citation citation={citation} documents={docs} onClose={() => setCitation(null)} />}
  </div>;
}
