export function joinCodePath(dir, name) {
  const folder = String(dir || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const leaf = String(name || "").replace(/\\/g, "/");
  if (!folder || folder === ".") return leaf;
  return `${folder}/${leaf}`;
}

export function gitStatusByPath(files = []) {
  return new Map(files.map((file) => [file.path, file]));
}

export function folderContainsChanges(dir, files = []) {
  if (!files.length) return false;
  if (!dir || dir === ".") return true;
  const prefix = `${dir}/`;
  return files.some((file) => file.path === dir || file.path.startsWith(prefix));
}

export function defaultExpandedDirs(files = []) {
  const open = new Set();
  for (const file of files) {
    const parts = String(file.path || "").split("/").filter(Boolean);
    let acc = "";
    for (let index = 0; index < parts.length - 1; index += 1) {
      acc = acc ? `${acc}/${parts[index]}` : parts[index];
      open.add(acc);
    }
  }
  return open;
}

export function mergeExpandedDirs(current = new Set(), wanted = new Set(), collapsedByUser = new Set()) {
  let changed = false;
  const next = new Set(current);
  wanted.forEach((dir) => {
    if (collapsedByUser.has(dir) || next.has(dir)) return;
    next.add(dir);
    changed = true;
  });
  return changed ? next : current;
}

export function deletedChangeFiles(files = []) {
  return files.filter((file) => file.status === "deleted");
}
