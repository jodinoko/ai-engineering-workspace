import { useState } from "react";
import { FolderGit2, GitCompare, RotateCw } from "lucide-react";
import { Button, Heading, Section } from "../../components/ui";
import AddProjectButton from "../../components/AddProjectButton";
import BranchReview, { RequestError, ReviewLaunch, useResource } from "./BranchReview";
import ProjectChat from "./CodeSearch";
import { FileTree, FileViewer } from "./RepositoryFiles";
import { branchRef } from "./reviewData";

function Project({ project, section, sidebar }) {
  const [selectedRef, setSelectedRef] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [view, setView] = useState("code");
  const [location, setLocation] = useState(null);
  const [launch, setLaunch] = useState(false);
  const [draftId, setDraftId] = useState(null);
  const [chatOpen, setChatOpen] = useState(false);
  // Project is keyed by repository, so this approval is never persisted or shared with another project.
  const [approved, setApproved] = useState(null);
  const local = project?.kind === "local";
  const url = `/api/projects/${project?.id}`;
  // Retain the current snapshot while checking refs, so an unchanged refresh doesn't reset chat.
  const [snapshot, setSnapshot] = useState(null);
  const branchesResource = useResource(local && `${url}/branches`, section.active, undefined, refresh);
  const latest = branchesResource.data;
  if (latest && snapshot?.branches !== latest) setSnapshot({ branches: latest, refresh });
  const branches = latest ?? snapshot?.branches ?? [];
  const branch = branches.find((b) => branchRef(b) === selectedRef) ?? branches.find((b) => b.current) ?? branches[0];
  const ref = branch && branchRef(branch);
  const sha = branch?.sha;
  const browsing = sha && location?.branch === ref && location;
  const displayed = location?.pinned ? location : browsing ? { ...location, sha } : null;
  const updating = local && !latest && !branchesResource.error;
  const revision = snapshot?.refresh ?? 0;

  function openFile(file, source) {
    setLocation({ ...file, source, branch: ref, pinned: source !== "tree" });
    setView("code");
    setChatOpen(false);
    section.setMenu(false);
  }
  function selectBranch(event) {
    setSelectedRef(event.target.value);
    setLocation(null);
    setView("code");
  }

  const tree = sha && <div className="sideblock">
    <label className="field project-branch">Ветка
      <select value={ref} onChange={selectBranch} disabled={updating}>
        {branches.map((b) => <option key={branchRef(b)} value={branchRef(b)}>{b.name}{b.remote ? " · удалённая" : ""}</option>)}
      </select>
    </label>
    <p className="kicker">Файлы · {sha.slice(0, 9)}</p>
    {section.active && <FileTree key={`${ref}:${sha}`} url={`${url}/code`} sha={sha} refresh={revision}
      selected={displayed?.sha === sha ? displayed.path : null} onOpen={(file) => openFile(file, "tree")} />}
  </div>;

  return <Section {...section} title="Проекты" crumb={project?.name} sidebar={sidebar(tree)}>
    {!project ? <Heading title="Проекты" detail={section.empty} /> : <>
      <Heading title={<span className="project-title">{project.name}{local && <Button icon={RotateCw}
        className="btn project-refresh" onClick={() => setRefresh((n) => n + 1)} disabled={updating}
        title="Обновить ветки и файлы" aria-label="Обновить проект" />}</span>}
        detail={<><FolderGit2 />{project.source}</>}
        actions={local && <Button className="cta" icon={GitCompare} disabled={branches.length < 2 || updating || !!branchesResource.error}
          onClick={() => setLaunch(true)}>Запустить ревью</Button>} />
      {!local ? <p className="empty">Для просмотра файлов добавьте локальную копию репозитория.</p> : <>
        <RequestError resource={branchesResource} />
        <div className="project-tabs row" role="group" aria-label="Вид проекта">
          <Button aria-pressed={view === "code"} onClick={() => { setView("code"); setChatOpen(false); }}>Код</Button>
          <Button aria-pressed={view === "review"} onClick={() => { setView("review"); setChatOpen(false); }}>Ревью</Button>
          {sha && <Button className="btn project-chat-toggle" aria-pressed={chatOpen}
            onClick={() => setChatOpen(!chatOpen)}>Чат проекта</Button>}
        </div>
        <div className={`project-layout${chatOpen ? " chat-open" : ""}`}>
          <div className="project-center">
            {view === "code" && (displayed ? <FileViewer url={`${url}/code`} location={displayed} refresh={revision} branchSha={sha}
              onBack={displayed.source === "review" ? () => setView("review") : null} /> : <p className="empty" role="status">
              {sha ? "Откройте файл в дереве проекта." : updating ? "Загрузка веток…" : branchesResource.error ?
                "Не удалось получить состояние репозитория." : "В репозитории пока нет веток."}</p>)}
            <div hidden={view !== "review"}>
              <BranchReview projectId={project.id} branches={branches} active={section.active && view === "review"}
                draftId={draftId} setDraftId={setDraftId} refresh={revision} onOpenFile={(file) => openFile(file, "review")} />
            </div>
          </div>
          {sha && <ProjectChat key={`${ref}:${sha}`} projectId={project.id} branch={ref} sha={sha} modelRevision={section.modelRevision}
            approved={approved} setApproved={setApproved} onOpen={(file) => openFile(file, "chat")} />}
        </div>
        {launch && section.active && branch && <ReviewLaunch projectId={project.id} branches={branches} branch={branch}
          refresh={revision} onClose={() => setLaunch(false)} onStarted={(id) => {
            setLaunch(false); setDraftId(id); setView("review"); setChatOpen(false);
          }} />}
      </>}
    </>}
  </Section>;
}

export default function Projects(section) {
  const projects = useResource("/api/projects", section.active);
  const [added, setAdded] = useState([]);
  const [selected, setSelected] = useState(null);
  const repos = projects.data && [...new Map([...projects.data, ...added].map((repo) => [repo.id, repo])).values()];
  const sidebar = (tree) => <>
    <p className="kicker">Репозитории</p>
    <AddProjectButton endpoint="/api/projects/from-folder" disabled={!repos} onAdded={(repo) => {
      setAdded((previous) => [...previous, repo]); setSelected(repo); section.setMenu(false);
    }} />
    <RequestError resource={projects} />
    {repos?.map((repo) => <div key={repo.id}>
      <Button icon={FolderGit2} title={repo.source} aria-expanded={selected?.id === repo.id}
        className={"treeitem treeproject" + (selected?.id === repo.id ? " pick" : "")}
        onClick={() => setSelected(selected?.id === repo.id ? null : repo)}>{repo.name}</Button>
      {selected?.id === repo.id && tree}
    </div>)}
  </>;
  return <Project key={selected?.id ?? "none"} project={selected} sidebar={sidebar}
    section={{ ...section, empty: projects.error ? "Не удалось загрузить проекты." : !repos ? "Загрузка проектов…" :
      repos.length ? "Выберите репозиторий." : "Список проектов пуст." }} />;
}
