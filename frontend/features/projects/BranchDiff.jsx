import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileCode2 } from "lucide-react";
import { Badge, Button } from "../../components/ui";
import { patchRows } from "./reviewData";

const statuses = {
  A: "Добавлен", D: "Удалён", R: "Переименован", M: "Изменён", T: "Изменён тип",
};

function Patch({ file, location }) {
  const rows = useMemo(() => patchRows(file.patch || ""), [file.patch]);
  const target = useRef(null);
  useEffect(() => {
    if (location && target.current) {
      target.current.focus({ preventScroll: true });
      target.current.scrollIntoView({ block: "center", inline: "nearest" });
    }
  }, [location]);
  if (file.binary) return <p className="review-diff-note">Двоичный файл</p>;
  return <>
    {!rows.some((row) => row.type !== "meta") && <p className="review-diff-note">Текстовые строки не изменились.</p>}
    {rows.length > 0 && <div className="review-patch" tabIndex={0} role="region" aria-label={"Diff · " + file.path}>
      {rows.map((row, i) => {
        const marked = !!location && (location.side === "old" ? row.oldLine : row.newLine) === location.line;
        return <div key={i} className={"review-line review-line-" + row.type + (marked ? " marked" : "")}
          ref={marked ? target : undefined} tabIndex={marked ? -1 : undefined}>
          <span aria-hidden="true">{row.oldLine}</span><span aria-hidden="true">{row.newLine}</span>
          <code>{row.text}</code>
        </div>;
      })}
    </div>}
  </>;
}

export default function BranchDiff({ diff, location, saved = false }) {
  const initialFile = location && diff.files.find((file) => file.path === location.path || file.old_path === location.path);
  const [opened, setOpened] = useState(initialFile?.path ?? diff.files[0]?.path);
  if (!diff.files.length) return <p className="empty">В выбранной паре веток нет изменений.</p>;
  return <section className="stack" aria-label={saved ? "Сохранённые изменения" : "Изменения ветки"}>
    <div className="sectionhead">
      <h3>{saved ? "Сохранённые изменения" : "Изменения ветки"}</h3>
      <span className="meta">Файлов · {diff.files.length}</span>
    </div>
    {diff.files.map((file) => <div key={file.path} className="panel">
      <Button className="review-file-head" aria-expanded={opened === file.path}
        icon={opened === file.path ? ChevronDown : ChevronRight}
        onClick={() => setOpened(opened === file.path ? null : file.path)}>
        <FileCode2 /><code>{file.old_path && file.old_path !== file.path && file.old_path + " → "}{file.path}</code>
        <Badge>{statuses[file.status] || file.status}</Badge>
      </Button>
      {opened === file.path && <Patch file={file} location={initialFile === file ? location : null} />}
    </div>)}
  </section>;
}
