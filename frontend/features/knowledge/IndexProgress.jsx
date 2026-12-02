import { useEffect, useState } from "react";
import { ListChecks } from "lucide-react";
import { Button, Dialog } from "../../components/ui";
import { request } from "../../lib/request";
import { indexJobsUrl } from "./api";
import { DocumentStatus } from "./IndexStatus";

export function useIndexJobs() {
  const [jobs, setJobs] = useState([]);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function poll() {
      let delay = 10000;
      try {
        const data = await request(indexJobsUrl, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setJobs(data);
        setError("");
        if (data.some((job) => job.queued || job.running)) delay = 2000;
      } catch (e) {
        if (!controller.signal.aborted) setError(e.message);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, delay);
      }
    }
    poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [revision]);
  return { jobs, error, refresh: () => setRevision((n) => n + 1) };
}

function jobSummary(job) {
  return [
    "Обработано " + (job.done + job.failed) + " из " + job.total,
    job.failed && "успешно " + job.done,
    job.queued && "в очереди " + job.queued,
    job.running && "в работе " + job.running,
    job.failed && "ошибок " + job.failed,
  ].filter(Boolean).join(" · ");
}

function JobDetails({ job }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Задание №{job.id} · {jobSummary(job)}</summary>
    {open && <ul className="index-job-items">{job.items.map((item) =>
      <li key={item.source_id + ":" + item.path}>
        <span>{item.source_name || ("Источник №" + item.source_id)} / {item.path}</span>
        <DocumentStatus doc={item} />
        {item.error && <small className="danger">{item.error}</small>}
      </li>)}</ul>}
  </details>;
}

export function IndexProgress({ jobs, error, refresh }) {
  const [open, setOpen] = useState(false);
  const active = jobs.filter((job) => job.queued || job.running);
  const shown = active.length ? active : jobs.slice(0, 1);
  const totals = { done: 0, total: 0, queued: 0, running: 0, failed: 0 };
  for (const job of shown) {
    for (const key of Object.keys(totals)) totals[key] += job[key];
  }
  if (!shown.length && !error && !open) return null;
  return <footer className="index-progress">
    <Button className="index-progress-button" icon={ListChecks} aria-haspopup="dialog"
      onClick={() => { setOpen(true); refresh(); }}>
      <strong>Индексация</strong>
      {shown.length > 0 && <progress aria-label="Обработано документов" value={totals.done + totals.failed} max={totals.total || 1} />}
      <span>{error ? "Не удалось обновить прогресс" : jobSummary(totals)}</span>
    </Button>
    {open && <Dialog title="Прогресс индексации" onClose={() => setOpen(false)}>
      {error && <p className="danger" role="alert">{error}</p>}
      {jobs.map((job) => <JobDetails key={job.id} job={job} />)}
      {!jobs.length && !error && <p className="meta">Заданий пока нет.</p>}
      <div className="actions"><Button onClick={refresh}>Обновить</Button></div>
    </Dialog>}
  </footer>;
}
