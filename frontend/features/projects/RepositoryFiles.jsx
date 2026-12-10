import { useEffect, useRef, useState } from "react";
import { FileCode2, Folder, FolderOpen } from "lucide-react";
import { Button } from "../../components/ui";
import { request } from "../../lib/request";

function useGitObject(url, kind, sha, path, refresh) {
  const target = `${url}/${kind}?${new URLSearchParams({ sha, path })}`;
  const [state, setState] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request(target, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setState({ target, refresh, retry, data });
    }).catch((error) => {
      if (!controller.signal.aborted) setState({ target, refresh, retry, error: error.message });
    });
    return () => controller.abort();
  }, [target, refresh, retry]);
  return {
    ...(state?.target === target && state.refresh === refresh && state.retry === retry ? state : null),
    retry: () => setRetry((n) => n + 1),
  };
}

function GitError({ resource }) {
  return <p className="danger" role="alert">{resource.error} <Button onClick={resource.retry}>Повторить</Button></p>;
}

function TreeFolder({ entry, path, selected, ...props }) {
  const [expanded, setExpanded] = useState(null);
  const open = expanded ?? selected?.startsWith(path + "/") ?? false;
  return <div>
    <Button className="treeitem" icon={open ? FolderOpen : Folder} aria-expanded={open}
      title={path} onClick={() => setExpanded(!open)}>{entry.name}</Button>
    {open && <div className="indent"><FileTree path={path} selected={selected} {...props} /></div>}
  </div>;
}

export function FileTree({ url, sha, path = "", refresh, selected, onOpen }) {
  const tree = useGitObject(url, "tree", sha, path, refresh);
  if (tree.error) return <GitError resource={tree} />;
  if (!tree.data) return <p className="meta" role="status">Загрузка файлов…</p>;
  if (!tree.data.entries.length) return <p className="meta">Папка пуста.</p>;
  return tree.data.entries.map((entry) => {
    const fullPath = path ? `${path}/${entry.name}` : entry.name;
    return entry.kind === "directory"
      ? <TreeFolder key={entry.name} entry={entry} url={url} sha={sha} path={fullPath} refresh={refresh}
          selected={selected} onOpen={onOpen} />
      : <Button key={entry.name} className={"treeitem" + (selected === fullPath ? " pick" : "")}
          icon={FileCode2} title={entry.kind === "file" ? fullPath : `${fullPath} · просмотр недоступен`}
          disabled={entry.kind !== "file"} aria-pressed={selected === fullPath}
          onClick={() => onOpen({ sha, path: fullPath })}>{entry.name}</Button>;
  });
}

export function FileViewer({ url, location, refresh, branchSha, onBack }) {
  const { sha, path, line } = location;
  const file = useGitObject(url, "file", sha, path, refresh);
  const anchor = useRef(null);
  useEffect(() => {
    if (!file.data || !line) return;
    anchor.current?.focus({ preventScroll: true });
    anchor.current?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [file.data, line, location]);
  return <section className="panel project-file" aria-label="Содержимое файла">
    <div className="issue stack">
      <strong>{path}</strong>
      <code className="meta" title={sha}>{sha.slice(0, 9)}{sha !== branchSha && " · другая версия"}</code>
      {onBack && <div><Button onClick={onBack}>К ревью</Button></div>}
    </div>
    {file.error ? <div className="issue"><GitError resource={file} /></div> : !file.data
      ? <p className="issue meta" role="status">Загрузка файла…</p> : <div className="review-patch project-source">
        {(file.data.text.endsWith("\n") ? file.data.text.slice(0, -1) : file.data.text).split("\n").map((text, i) =>
          <div className={"review-line" + (i + 1 === line ? " project-line-target" : "")} key={i}
            ref={i + 1 === line ? anchor : null} tabIndex={i + 1 === line ? -1 : undefined}>
            <span>{i + 1}</span><code>{text || " "}</code>
          </div>)}
      </div>}
  </section>;
}
