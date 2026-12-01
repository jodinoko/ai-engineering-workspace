import { useState } from "react";
import { FolderOpen } from "lucide-react";
import { Button, Dialog, FormActions } from "../../components/ui";

export default function AddProject({ onAdd, onClose }) {
  const [source, setSource] = useState("");
  const [name, setName] = useState("");
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = saving || picking;
  const close = () => { if (!busy) onClose(); };

  async function pickFolder() {
    if (busy) return;
    setPicking(true);
    setError("");
    try {
      const response = await fetch("/api/projects/pick-folder", {
        method: "POST", headers: { "X-Workspace-Action": "pick-folder" },
      });
      const data = await response.json();
      if (!response.ok) {
        setError(typeof data.detail === "string" ? data.detail : "Не удалось открыть окно выбора папки.");
      } else if (data.path) {
        setSource(data.path);
      }
    } catch {
      setError("Не удалось открыть окно выбора папки.");
    } finally {
      setPicking(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: source.trim(), name: name.trim() }),
      });
      if (!response.ok) {
        const { detail } = await response.json();
        setError(typeof detail === "string" ? detail : "Проверьте путь и название проекта.");
      } else {
        onAdd(await response.json());
      }
    } catch {
      setError("Не удалось добавить проект. Попробуйте ещё раз.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog title="Добавить проект" onClose={close}>
      <form className="stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="project-source">Путь к локальному репозиторию или URL</label>
          <div className="project-source">
            <input id="project-source" name="source" required maxLength={4096} spellCheck={false}
              disabled={busy} value={source} onChange={(e) => setSource(e.target.value)}
              placeholder="Путь или URL" />
            <Button icon={FolderOpen} disabled={busy} onClick={pickFolder}>
              Выбрать папку
            </Button>
          </div>
        </div>
        <label className="field">
          Название в списке (необязательно)
          <input name="name" maxLength={80} placeholder="По имени репозитория" disabled={busy}
            value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <span className="meta" role="status">{picking ? "Выберите папку в окне macOS." : error}</span>
        <FormActions onClose={close} disabled={busy}>
          {saving ? "Добавление…" : "Добавить проект"}
        </FormActions>
      </form>
    </Dialog>
  );
}
