import { useEffect, useRef } from "react";

const labels = {
  indexed: "Проиндексирован",
  done: "Проиндексирован",
  pending: "Требует индексации",
  queued: "В очереди",
  running: "Индексируется",
  failed: "Ошибка индексации",
  empty: "Нет документов",
  unavailable: "Статус недоступен",
};

function Status({ status, label = labels[status], detail, compact }) {
  return <span className={"index-status index-" + status} title={detail || label} role={compact ? "img" : undefined}
    aria-label={compact ? (detail || label) : undefined}>
    <span className="index-dot" aria-hidden="true" />
    {!compact && label}
  </span>;
}

export function DocumentStatus({ doc, compact }) {
  const status = doc?.status || "unavailable";
  return <Status status={status} compact={compact} detail={doc?.error && labels[status] + " · " + doc.error} />;
}

export function FolderStatus({ source, path, compact }) {
  if (!source || source.error) return <Status status="unavailable" compact={compact} detail={source?.error} />;
  const folder = source.folders.get(path);
  if (!folder?.total) return <Status status="empty" compact={compact} />;
  let status = "pending", label = "Требует индексации";
  if (folder.running || folder.queued) {
    status = folder.running ? "running" : "queued";
    label = labels[status];
  } else if (folder.failed) {
    status = "failed";
    label = "Есть ошибки";
  } else if (folder.indexed === folder.total) {
    status = "indexed";
    label = "Проиндексировано";
  }
  const detail = label + " · " + folder.indexed + " из " + folder.total + " в индексе";
  return <Status status={status} label={label} detail={detail} compact={compact} />;
}

export function FolderCheckbox({ eligible = 0, selected = 0, disabled, label, onChange }) {
  const input = useRef(null);
  const mixed = selected > 0 && selected < eligible;
  useEffect(() => { input.current.indeterminate = mixed; }, [mixed]);
  return <input ref={input} type="checkbox" className="index-checkbox" aria-label={label} title={label}
    disabled={disabled || !eligible} checked={eligible > 0 && selected === eligible}
    onChange={(event) => onChange(event.target.checked)} />;
}
