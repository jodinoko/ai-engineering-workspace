import { Fragment, useEffect, useState } from "react";
import { FolderGit2, FolderPlus, GitBranch } from "lucide-react";
import { Badge, Button, Heading, Section } from "../../components/ui";
import AddProject from "./AddProject";

export default function Projects(section) {
  const [repos, setRepos] = useState(null);
  const [listError, setListError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState(null);
  const [branches, setBranches] = useState(null);
  const [branch, setBranch] = useState(null);
  const [branchError, setBranchError] = useState("");
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setListError(false);
      try {
        const response = await fetch("/api/projects", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const projects = await response.json();
        if (!controller.signal.aborted) setRepos(projects);
      } catch {
        if (!controller.signal.aborted) setListError(true);
      }
    }
    load();
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    if (!selected || selected.kind !== "local" || !section.active) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/projects/${selected.id}/branches`, {
          signal: controller.signal, cache: "no-store",
        });
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setBranchError(typeof data.detail === "string" ? data.detail : "Не удалось загрузить ветки.");
          return;
        }
        setBranchError("");
        setBranches(data);
        setBranch((prev) => data.find((b) => b.name === prev?.name && b.remote === prev.remote)
          ?? data.find((b) => b.current) ?? data[0] ?? null);
      } catch {
        if (!controller.signal.aborted) setBranchError("Не удалось загрузить ветки.");
      }
    }
    load();
    return () => controller.abort();
  }, [selected, section.active]);

  function openProject(project) {
    setBranches(null);
    setBranch(null);
    setBranchError("");
    setSelected(project);
  }
  const addButton = (className) => (
    <Button icon={FolderPlus} className={className} disabled={!repos} onClick={() => setAdding(true)}>
      Добавить проект
    </Button>
  );
  const sidebar = (
    <>
      <p className="kicker">Репозитории</p>
      {addButton("btn create")}
      {repos?.map((repo) => (
        <Fragment key={repo.id}>
          <Button icon={FolderGit2} aria-expanded={selected?.id === repo.id}
            className={"treeitem treeproject" + (selected?.id === repo.id ? " pick" : "")}
            onClick={() => openProject(selected?.id === repo.id ? null : repo)}>
            {repo.name}
          </Button>
          {selected?.id === repo.id && !branchError && branches?.length > 0 && (
            <div className="indent">
              {branches.map((b) => (
                <Button key={(b.remote ? "remote/" : "local/") + b.name} icon={GitBranch}
                  className={"treeitem" + (branch === b ? " pick" : "")}
                  aria-pressed={branch === b}
                  onClick={() => { setBranch(b); section.setMenu(false); }}>
                  {b.name}
                </Button>
              ))}
            </div>
          )}
        </Fragment>
      ))}
    </>
  );
  return (
    <Section {...section} title="Проекты" crumb={selected?.name} sidebar={sidebar}>
      {selected ? (
        <>
          <Heading title={selected.name} detail={<><FolderGit2 />{selected.source}</>} />
          {selected.kind === "url" ? (
            <p className="empty">Для просмотра веток добавьте локальную копию репозитория.</p>
          ) : branchError || !branch ? (
            <p className="empty" role="status">
              {branchError || (branches ? "В репозитории пока нет веток." : "Загрузка веток…")}
            </p>
          ) : (
            <div className="row">
              <GitBranch size={16} /><strong>{branch.name}</strong>
              <Badge>{branch.current ? "Текущая ветка" : branch.remote ? "Удалённая ветка" : "Локальная ветка"}</Badge>
            </div>
          )}
        </>
      ) : (
        <Heading title="Проекты"
          detail={listError ? "Не удалось загрузить проекты." : !repos ? "Загрузка проектов…"
            : repos.length ? "Выберите репозиторий." : "Список проектов пуст."}
          actions={listError ? <Button onClick={() => setRefresh(refresh + 1)}>Повторить</Button> : addButton("cta")} />
      )}
      {adding && <AddProject onClose={() => setAdding(false)} onAdd={(repo) => {
        setRepos((prev) => [...prev, repo]);
        openProject(repo);
        setAdding(false);
        section.setMenu(false);
      }} />}
    </Section>
  );
}
