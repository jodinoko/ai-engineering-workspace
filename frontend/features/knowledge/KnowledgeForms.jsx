import { useState } from "react";
import { Button, Dialog, FormActions } from "../../components/ui";
import { request } from "../../lib/request";
import { join, sourcesUrl } from "./api";

export function AddEntry({ kind, source, tree, folder, onAdd, onClose }) {
  const isFolder = kind === "folder";
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [target, setTarget] = useState(folder);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  function close() { if (!busy) onClose(); }
  async function readFile(event) {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > 350000) { setMessage("Выберите текстовый файл до 350 КБ."); return; }
    setBusy(true);
    try {
      setBody(await file.text());
      setName(file.name);
      setMessage("");
    } catch { setMessage("Не удалось прочитать файл."); }
    finally { setBusy(false); }
  }
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    let label = name.trim();
    if (!label || label.startsWith(".") || label.includes("/")) {
      setMessage("Введите название без пути."); return;
    }
    if (!isFolder && !body.trim()) { setMessage("Заполните текст документа."); return; }
    if (!isFolder && !label.includes(".")) label += ".md";
    setBusy(true);
    setMessage("");
    try {
      const entry = await request(`${sourcesUrl}/${source.id}/entries`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Workspace-Action": "create-entry" },
        body: JSON.stringify({ path: join(target, label), text: isFolder ? null : body }),
      });
      onAdd(entry.path);
    } catch (e) { setMessage(e.message); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title={isFolder ? "Новая папка" : "Добавить документ"} onClose={close}>
      <form className="stack" onSubmit={submit}>
        {!isFolder && <label className="field">Файл с Mac · Markdown или TXT
          <input type="file" accept=".md,.markdown,.txt" disabled={busy} onChange={readFile} />
        </label>}
        <label className="field">Название
          <input required value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
        </label>
        <label className="field">Где создать
          <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy}>
            {Object.keys(tree).map((p) => <option key={p} value={p}>{join(source.name, p)}</option>)}
          </select>
        </label>
        {!isFolder && <label className="field">Содержимое
          <textarea required rows="3" maxLength={350000} value={body} onChange={(e) => setBody(e.target.value)} disabled={busy} />
        </label>}
        <p className="meta" role="status">{message || "Будет создано в выбранной папке на Mac."}</p>
        <FormActions onClose={close} disabled={busy}>{isFolder ? "Создать папку" : "Добавить документ"}</FormActions>
      </form>
    </Dialog>
  );
}

export function RemoveEntry({ source, path, kind, onRemove, onClose }) {
  const [trash, setTrash] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isFolder = kind !== "document";
  const subject = isFolder ? "Папка со всем содержимым" : "Файл";

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await request(`${sourcesUrl}/${source.id}/entries?trash=${trash}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", "X-Workspace-Action": "remove-entry" },
        body: JSON.stringify({ kind, path }),
      });
      onRemove();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return <Dialog title={isFolder ? "Удалить папку из Базы знаний?" : "Удалить файл из Базы знаний?"}
    onClose={() => { if (!busy) onClose(); }}>
    <p className="removal-path">{join(source.path, path)}</p>
    <label><input type="checkbox" checked={trash} disabled={busy}
      onChange={(e) => setTrash(e.target.checked)} /> Также удалить из файловой системы</label>
    <p className="meta">{subject}{trash ? " отправится в Корзину на Mac." : " останется на Mac."}</p>
    {error && <p className="meta" role="alert">{error}</p>}
    <div className="actions">
      <Button disabled={busy} onClick={onClose}>Отмена</Button>
      <Button className="btn danger" disabled={busy} onClick={remove}>Удалить</Button>
    </div>
  </Dialog>;
}
