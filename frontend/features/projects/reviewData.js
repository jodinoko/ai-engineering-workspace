export function branchRef(branch) {
  return (branch.remote ? "refs/remotes/" : "refs/heads/") + branch.name;
}

export function refLabel(ref) {
  return ref.replace(/^refs\/(heads|remotes)\//, "");
}

export function defaultBase(branches) {
  const refs = branches.map(branchRef);
  const fallback = branches.find((branch) => branch.current) ?? branches[0];
  return ["refs/heads/main", "refs/heads/master", "refs/remotes/origin/main", "refs/remotes/origin/master"]
    .find((ref) => refs.includes(ref)) ?? (fallback ? branchRef(fallback) : "");
}

export function patchRows(patch) {
  const lines = patch.split("\n");
  if (!lines.at(-1)) lines.pop();
  let old = null;
  let next = null;
  return lines.map((text) => {
    let oldLine = null;
    let newLine = null;
    let type = "meta";
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      old = Number(hunk[1]);
      next = Number(hunk[2]);
    } else if (text.startsWith("diff --git ")) {
      old = next = null;
    } else if (old !== null) {
      if (text.startsWith("-")) { oldLine = old++; type = "rem"; }
      if (text.startsWith("+")) { newLine = next++; type = "add"; }
      if (text.startsWith(" ")) { oldLine = old++; newLine = next++; type = "context"; }
    }
    return { text, oldLine, newLine, type };
  });
}

export const documentKey = ({ source_id, path }) => JSON.stringify([source_id, path]);

export const stageLabels = {
  queued: "В очереди", reviewing: "Анализ изменений", validating: "Проверка замечаний",
  done: "Завершено", failed: "Ошибка",
};

export const isRunning = (status) => ["queued", "reviewing", "validating"].includes(status);
