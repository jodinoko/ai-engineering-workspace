import { useState } from "react";
import { FolderPlus } from "lucide-react";
import { request } from "../lib/request";
import { Button } from "./ui";

export default function AddProjectButton({ endpoint, onAdded, disabled = false }) {
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");

  async function chooseFolder() {
    if (picking || disabled) return;
    setPicking(true);
    setError("");
    try {
      const project = await request(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Workspace-Action": "pick-folder" },
        body: JSON.stringify({}),
      });
      if (project) onAdded(project);
    } catch (e) {
      setError(e.message);
    } finally {
      setPicking(false);
    }
  }

  return (
    <>
      <Button icon={FolderPlus} className="btn create" disabled={picking || disabled} onClick={chooseFolder}>
        {picking ? "Выберите папку в Finder…" : "Добавить проект"}
      </Button>
      {error && <p className="meta" role="alert">{error}</p>}
    </>
  );
}
