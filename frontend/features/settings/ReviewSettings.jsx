import { Dialog } from "../../components/ui";
import { RequestError, useResource } from "../projects/BranchReview";
import GuidelinePicker from "../projects/GuidelinePicker";

export default function ReviewSettings({ onClose, onSaved }) {
  const settings = useResource("/api/settings/guidelines");
  if (!settings.data) return <Dialog title="Общие гайдлайны ревью" onClose={onClose}>
    <RequestError resource={settings} />
    {!settings.error && <p className="meta" role="status">Загрузка настроек…</p>}
  </Dialog>;
  return <GuidelinePicker settingsUrl="/api/settings/guidelines" documents={settings.data.documents}
    onClose={onClose} onSaved={onSaved} />;
}
