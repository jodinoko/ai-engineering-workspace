import { useEffect, useRef, useState } from "react";
import { request } from "../../lib/request";
import { documentUrl } from "./api";

export default function DocumentView({ source, path, anchor }) {
  const pdf = path.toLowerCase().endsWith(".pdf");
  const url = documentUrl(source, path);
  const [parts, setParts] = useState(null);
  const [error, setError] = useState("");
  const hit = useRef(null);
  let paragraph = anchor;
  if (parts && anchor?.text) {
    const normalize = (text) => text.trim().replace(/\s+/g, " ");
    const normalized = parts.map(normalize);
    const passage = normalized.filter(Boolean).join(" ").indexOf(normalize(anchor.text));
    let offset = 0;
    paragraph = normalized.findIndex((part) => {
      if (!part) return false;
      offset += part.length + 1;
      return passage >= 0 && offset > passage;
    });
  }
  const pdfUrl = anchor?.page ? url + "#page=" + anchor.page : url;
  useEffect(() => {
    if (pdf) return;
    const controller = new AbortController();
    request(url, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setParts(data.parts);
    }).catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [url, pdf]);
  useEffect(() => { hit.current?.scrollIntoView({ block: "nearest" }); }, [anchor, parts]);
  if (pdf) return <div className="stack">
    <iframe className="knowledge-pdf" title={path} src={pdfUrl} />
    <a className="link" href={pdfUrl} target="_blank" rel="noreferrer">Открыть PDF в отдельной вкладке</a>
  </div>;
  if (!parts) return <p className="meta" role="status">{error || "Загрузка документа…"}</p>;
  return <div className="docbody">{parts.map((p, i) => <p key={i}
    ref={i === paragraph ? hit : null} className={"para" + (i === paragraph ? " focuspara" : "")}>{p}</p>)}</div>;
}
