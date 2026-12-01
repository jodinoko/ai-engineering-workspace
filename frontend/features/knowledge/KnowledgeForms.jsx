import { useRef, useState } from "react";
import { Dialog, FormActions } from "../../components/ui";

export function ImportProject({ folders, onImport, onClose }) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    if (busy) return;
    const files = [...form.elements.directory.files];
    const directory = files[0]?.webkitRelativePath.split("/")[0];
    if (!directory) {
      setMessage("Выберите локальную папку с файлами.");
      return;
    }
    const name = form.elements.projectName.value.trim() || directory;
    if (folders.some((f) => f.parent === -1 && f.name.toLowerCase() === name.toLowerCase())) {
      setMessage("Проект с таким названием уже есть. Введите другое название.");
      return;
    }
    setBusy(true);
    setMessage("Чтение документов…");
    const entries = [];
    try {
      for (const file of files) {
        if (!/\.(md|markdown|txt)$/i.test(file.name)) continue;
        const text = await file.text();
        if (!form.isConnected) return;
        entries.push({
          path: file.webkitRelativePath.split("/").slice(1, -1),
          name: file.name,
          parts: text.split(/\r?\n\s*\r?\n/),
        });
      }
    } catch {
      if (form.isConnected) {
        setBusy(false);
        setMessage("Не удалось прочитать документы. Проверьте доступ к папке и попробуйте ещё раз.");
      }
      return;
    }
    onImport(name, directory, entries);
  }
  return (
    <Dialog title="Добавить проект" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <label className="field">
          Локальная папка
          <input
            name="directory"
            type="file"
            webkitdirectory=""
            multiple
            required
            disabled={busy}
            aria-describedby="directory-help"
          />
        </label>
        <p className="meta" id="directory-help">
          Из выбранной папки будут добавлены документы Markdown и TXT с их вложенными папками.
        </p>
        <label className="field">
          Название проекта
          <input name="projectName" maxLength={100} placeholder="По названию папки" disabled={busy} />
        </label>
        <span className="meta" role="status">
          {message}
        </span>
        <FormActions onClose={onClose} disabled={busy}>
          Добавить проект
        </FormActions>
      </form>
    </Dialog>
  );
}

export function AddEntry({ kind, folder, folders, path, rootOf, onAdd, onClose }) {
  const isFolder = kind === "folder";
  const [name, setName] = useState(""),
    [body, setBody] = useState(""),
    [parent, setParent] = useState(folder);
  const [message, setMessage] = useState(""),
    [reading, setReading] = useState(false);
  const request = useRef(0);
  async function readFile(e) {
    const input = e.target,
      file = input.files[0],
      token = ++request.current;
    setReading(false);
    if (!file) return;
    if (file.size > 350000) {
      setMessage("Выберите текстовый файл до 350 КБ.");
      return;
    }
    setReading(true);
    try {
      const text = await file.text();
      if (input.isConnected && token === request.current) {
        setName(file.name);
        setBody(text);
        setMessage("Файл прочитан локально.");
      }
    } catch {
      if (token === request.current) setMessage("Не удалось прочитать файл.");
    } finally {
      if (token === request.current) setReading(false);
    }
  }
  function submit(e) {
    e.preventDefault();
    const label = name.trim();
    if (!label || (isFolder && label.includes("/"))) {
      setMessage(isFolder ? "Введите название одной папки." : "Заполните название.");
      return;
    }
    if (
      isFolder &&
      folders.some((f) => f.parent === parent && f.name.toLowerCase() === label.toLowerCase())
    ) {
      setMessage("В этом разделе уже есть папка с таким названием.");
      return;
    }
    if (!isFolder && !body.trim()) {
      setMessage("Заполните текст документа.");
      return;
    }
    onAdd(label, parent, body.trim());
  }
  return (
    <Dialog title={isFolder ? "Новая папка" : "Добавить документ"} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {!isFolder && (
          <label className="field">
            Файл с Mac · Markdown или TXT
            <input type="file" accept=".md,.markdown,.txt,text/plain,text/markdown" onChange={readFile} />
          </label>
        )}
        <label className="field">
          Название
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={isFolder ? 80 : 100}
            placeholder={isFolder ? "Например, интеграции" : "Например, контракт API"}
          />
        </label>
        <label className="field">
          {isFolder ? "Где создать" : "Папка"}
          <select value={parent} onChange={(e) => setParent(Number(e.target.value))}>
            {folders.map(
              (f, id) =>
                rootOf(id) === rootOf(folder) && (
                  <option key={id} value={id}>
                    {path(id)}
                  </option>
                ),
            )}
          </select>
        </label>
        {!isFolder && (
          <label className="field">
            Содержимое
            <textarea
              required
              rows="3"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Выберите файл или вставьте текст"
            />
          </label>
        )}
        <span className="meta" role="status">
          {message}
        </span>
        <FormActions onClose={onClose} disabled={reading}>
          {isFolder ? "Создать папку" : "Добавить документ"}
        </FormActions>
      </form>
    </Dialog>
  );
}
