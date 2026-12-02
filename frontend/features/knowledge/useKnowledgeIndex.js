import { useEffect, useMemo, useState } from "react";
import { request } from "../../lib/request";
import { indexCatalogUrl, indexJobsUrl } from "./api";
import { buildSelection, toggleFolders } from "./indexSelection";

export default function useKnowledgeIndex({ active, revision, modelRevision }, { jobs, refresh }) {
  const [catalog, setCatalog] = useState([]);
  const [checked, setChecked] = useState(() => new Map());
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [catalogRevision, setCatalogRevision] = useState(0);
  const running = jobs.some((job) => job.queued || job.running);
  const latest = jobs[0]?.id;

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let timer;
    setLoading(true);
    async function load() {
      try {
        const { sources } = await request(indexCatalogUrl, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setCatalog(sources);
        setError("");
      } catch (e) {
        if (!controller.signal.aborted) setError(e.message);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          if (running) timer = setTimeout(load, 3000);
        }
      }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [active, revision, modelRevision, catalogRevision, running, latest]);

  const selection = useMemo(() => buildSelection(catalog, checked), [catalog, checked]);
  function toggle(sourceId, path, value) {
    setMessage("");
    setChecked((previous) => toggleFolders(previous, selection, sourceId, path, value));
  }
  async function submit() {
    if (submitting || loading || error || !selection.selected) return;
    setSubmitting(true);
    setMessage("");
    try {
      const { queued } = await request(indexJobsUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Workspace-Action": "index-documents" },
        body: JSON.stringify({ folders: selection.targets }),
      });
      setChecked(new Map());
      setMessage(queued ? "Добавлено в очередь: " + queued : "Новых документов для индексации нет.");
      setCatalogRevision((n) => n + 1);
      refresh();
    } catch (e) { setMessage(e.message); }
    finally { setSubmitting(false); }
  }
  return {
    ...selection, loading, message, error, disabled: submitting || loading || !!error,
    toggle, submit, reload: () => setCatalogRevision((n) => n + 1),
  };
}
