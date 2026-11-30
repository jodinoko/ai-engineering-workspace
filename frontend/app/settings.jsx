import { useState } from "react";
import { modelCatalog, modelLabels } from "./data";
import { Dialog, FormActions } from "./components";

export function validRoles(roles) {
  return Object.keys(modelLabels).every((role) =>
    modelCatalog.some(
      (model) => model.id === roles?.[role] && model.kind === (role === "embedding" ? "embedding" : "text"),
    ),
  );
}

export default function Settings({ models, onSave, onClose }) {
  const [draft, setDraft] = useState(models);
  const [id, setId] = useState(models.reviewer);
  const model = modelCatalog.find((m) => m.id === id);
  const missing = Object.keys(modelLabels).filter((role) => !draft[role]);
  return (
    <Dialog title="Настройки моделей" onClose={onClose}>
      <form
        className="stack model-settings"
        onSubmit={(e) => {
          e.preventDefault();
          if (validRoles(draft)) onSave(draft);
        }}
      >
        <label className="field">
          Модели проекта
          <select value={id} onChange={(e) => setId(e.target.value)}>
            {modelCatalog.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id} · {m.provider}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="model-roles">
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
          {missing.length > 0 &&
            "Выберите исполнителя для ролей: " + missing.map((r) => modelLabels[r]).join(", ") + "."}
        </p>
        <FormActions onClose={onClose} disabled={missing.length > 0}>
          Сохранить
        </FormActions>
      </form>
    </Dialog>
  );
}
