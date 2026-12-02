import { parent } from "./api.js";

function sourceSelection(source, rules) {
  const folders = new Map();
  const documents = new Map(source.documents.map((doc) => [doc.path, doc]));

  function getFolder(path) {
    if (folders.has(path)) return folders.get(path);
    const ancestor = path ? getFolder(parent(path)) : null;
    const folder = {
      path, ancestor, children: [], total: 0, indexed: 0, failed: 0, running: 0, queued: 0,
      ownEligible: 0, eligible: 0, selected: 0, hasOverrides: false,
      checked: rules.get(path) ?? ancestor?.checked ?? false,
    };
    folders.set(path, folder);
    ancestor?.children.push(folder);
    return folder;
  }

  const root = getFolder("");
  for (const path of rules.keys()) {
    for (let folder = getFolder(path).ancestor; folder && !folder.hasOverrides; folder = folder.ancestor) {
      folder.hasOverrides = true;
    }
  }
  for (const doc of documents.values()) {
    const own = getFolder(parent(doc.path));
    const eligible = doc.status === "pending" || doc.status === "failed";
    if (eligible) own.ownEligible++;
    for (let folder = own; folder; folder = folder.ancestor) {
      folder.total++;
      if (doc.status === "indexed") folder.indexed++;
      if (doc.status === "failed") folder.failed++;
      if (doc.status === "running") folder.running++;
      if (doc.status === "queued") folder.queued++;
      if (eligible) {
        folder.eligible++;
        if (own.checked) folder.selected++;
      }
    }
  }
  return { ...source, documents, folders, root };
}

function collectTargets(sourceId, folder, targets) {
  if (!folder.selected) return;
  if (folder.checked && !folder.hasOverrides) {
    targets.push({ source_id: sourceId, path: folder.path });
    return;
  }
  if (folder.ownEligible && folder.checked) {
    targets.push({ source_id: sourceId, path: folder.path, recursive: false });
  }
  for (const child of folder.children) collectTargets(sourceId, child, targets);
}

export function buildSelection(sources, checked) {
  const bySource = new Map();
  const targets = [];
  let eligible = 0, selected = 0;
  for (const source of sources) {
    const state = sourceSelection(source, checked.get(source.id) || new Map());
    bySource.set(source.id, state);
    if (source.error) continue;
    eligible += state.root.eligible;
    selected += state.root.selected;
    collectTargets(source.id, state.root, targets);
  }
  return { bySource, targets, eligible, selected };
}

export function toggleFolders(previous, selection, sourceId, path, value) {
  const next = new Map(previous);
  for (const source of selection.bySource.values()) {
    if (source.error || (sourceId !== null && source.id !== sourceId)) continue;
    const rules = new Map(next.get(source.id));
    for (const existing of rules.keys()) {
      if (!path || existing === path || existing.startsWith(path + "/")) rules.delete(existing);
    }
    let ancestor = path;
    while (ancestor) {
      ancestor = parent(ancestor);
      if (rules.has(ancestor)) break;
    }
    if (value !== (rules.get(ancestor) ?? false)) rules.set(path, value);
    if (rules.size) next.set(source.id, rules);
    else next.delete(source.id);
  }
  return next;
}
