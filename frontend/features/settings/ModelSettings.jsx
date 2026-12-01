import { useEffect, useState } from "react";
import { Dialog, FormActions } from "../../components/ui";
import { modelLabels, providerLabels } from "./labels";

const endpoint = "/api/settings/models";

export default function Settings({ onSaved, onClose }) {
  const [catalog, setCatalog] = useState([]);
  const [draft, setDraft] = useState(null);
  const [id, setId] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const { models, assignments } = await response.json();
        if (controller.signal.aborted) return;
        setId(models.find((m) => m.id === assignments.reviewer)?.id ?? models[0].id);
        setCatalog(models);
        setDraft(assignments);
      } catch {
        if (!controller.signal.aborted) setError("Не удалось загрузить настройки. Откройте их ещё раз.");
      }
    }
    load();
    return () => controller.abort();
  }, []);

  if (!draft) {
    return (
      <Dialog title="Настройки моделей" onClose={onClose}>
        <p className="meta" role="status">{error || "Загрузка настроек…"}</p>
      </Dialog>
    );
  }

  const model = catalog.find((m) => m.id === id);
  const missing = Object.keys(modelLabels).filter((role) => !catalog.some(
    (m) => m.id === draft[role] && m.kind === (role === "embedding" ? "embedding" : "text"),
  ));
  function close() {
    if (!saving) onClose();
  }
  async function save(e) {
    e.preventDefault();
    if (saving || missing.length) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      if (!response.ok) throw new Error();
    } catch {
      setError("Не удалось сохранить настройки. Попробуйте ещё раз.");
      setSaving(false);
      return;
    }
    onSaved();
  }
  return (
    <Dialog title="Настройки моделей" onClose={close}>
      <form className="stack model-settings" onSubmit={save} aria-busy={saving}>
        <label className="field">
          Модели проекта
          <select value={id} disabled={saving} onChange={(e) => setId(e.target.value)}>
            {catalog.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id} · {providerLabels[m.provider] || m.provider}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="model-roles" disabled={saving}>
          <legend>Роли модели</legend>
          {Object.entries(modelLabels)
            .filter(([role]) => (role === "embedding") === (model.kind === "embedding"))
            .map(([role, label]) => (
              <label key={role} className="model-role">
                <input
                  type="checkbox"
                  checked={draft[role] === id}
                  onChange={(e) => setDraft({ ...draft, [role]: e.target.checked ? id : null })}
                />
                <span>
                  {label}
                  {draft[role] !== id && (
                    <small>{draft[role] ? "Назначена " + draft[role] : "Роль свободна"}</small>
                  )}
                </span>
              </label>
            ))}
        </fieldset>
        <p className="meta">Чтобы передать роль этой модели, поставьте галочку.</p>
        <p className="meta" role="status">
          {error || (missing.length > 0 &&
            "Выберите исполнителя для ролей: " + missing.map((r) => modelLabels[r]).join(", ") + ".")}
        </p>
        <FormActions onClose={close} disabled={saving || missing.length > 0}>
          {saving ? "Сохранение…" : "Сохранить"}
        </FormActions>
      </form>
    </Dialog>
  );
}
