import { useState } from "react";
import { FolderGit2, FolderPlus } from "lucide-react";
import { Button, Dialog, FormActions, Heading, Section } from "../../components/ui";

function AddProject({ repos, onAdd, onClose }) {
  const [error, setError] = useState("");
  function submit(e) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const source = values.get("source").trim().replace(/\/+$/, "");
    if (!/^(?:\/|~\/).+|^git@[\w.-]+:[^\s]+$|^(?:https?|ssh):\/\/[^\s/]+\/[^\s]+$/i.test(source)) {
      setError("Укажите URL репозитория или полный путь к локальной папке.");
      return;
    }
    if (repos.some((p) => p.source === source)) {
      setError("Этот репозиторий уже есть в списке.");
      return;
    }
    const name =
      values.get("name").trim() ||
      source
        .split(/[/:]/)
        .pop()
        .replace(/\.git$/i, "");
    if (!name) {
      setError("Укажите название проекта.");
      return;
    }
    onAdd({ id: crypto.randomUUID(), name, source });
  }
  return (
    <Dialog title="Добавить проект" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label className="field">
          URL Git-репозитория или путь на Mac
          <input
            name="source"
            required
            maxLength={300}
            placeholder="https://github.com/team/project.git"
            spellCheck={false}
          />
        </label>
        <label className="field">
          Название в списке (необязательно)
          <input name="name" maxLength={80} placeholder="По имени репозитория" />
        </label>
        <span className="meta" role="status">
          {error}
        </span>
        <FormActions onClose={onClose}>Добавить проект</FormActions>
      </form>
    </Dialog>
  );
}

export default function Projects(section) {
  const [repos, setRepos] = useState([]);
  const [selected, setSelected] = useState(null);
  const [adding, setAdding] = useState(false);
  const sidebar = (
    <>
      <p className="kicker">Репозитории</p>
      <Button icon={FolderPlus} className="btn create" onClick={() => setAdding(true)}>
        Добавить проект
      </Button>
      {repos.map((repo) => (
        <Button
          key={repo.id}
          icon={FolderGit2}
          className={"treeitem treeproject" + (selected?.id === repo.id ? " pick" : "")}
          onClick={() => {
            setSelected(repo);
            section.setMenu(false);
          }}
        >
          {repo.name}
        </Button>
      ))}
    </>
  );
  return (
    <Section {...section} title="Проекты" crumb={selected?.name} sidebar={sidebar}>
      {selected ? (
        <>
          <Heading
            title={selected.name}
            detail={
              <>
                <FolderGit2 />
                {selected.source}
              </>
            }
          />
          <p className="empty">Git не подключён. Ветки и история коммитов недоступны.</p>
        </>
      ) : (
        <Heading
          title="Проекты"
          detail="Список проектов пуст."
          actions={
            <Button icon={FolderPlus} className="cta" onClick={() => setAdding(true)}>
              Добавить проект
            </Button>
          }
        />
      )}
      {adding && (
        <AddProject
          repos={repos}
          onClose={() => setAdding(false)}
          onAdd={(repo) => {
            setRepos((prev) => [...prev, repo]);
            setSelected(repo);
            setAdding(false);
            section.setMenu(false);
          }}
        />
      )}
    </Section>
  );
}
