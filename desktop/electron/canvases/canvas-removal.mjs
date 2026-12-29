/**
 * Deleting a canvas removes it everywhere Outpost put it: the public link comes
 * down, the Project Documents that point at it are archived, and the canvas
 * files are removed. Documents may store either the canvas storage id or the
 * stable canvas id, so both are archived when they differ.
 *
 * A failure to unpublish or archive does not keep the canvas files; it is
 * reported in `warnings` so the caller can tell the user what is left.
 */
export async function removeCanvasEverywhere({ fileId, canvasId = "" } = {}, { canvasManager, publications = null, workspace = null } = {}) {
  const id = String(fileId || "").trim();
  if (!id) throw new Error("Only canvases can be deleted.");
  const warnings = [];

  let unpublished = false;
  try {
    const publication = publications?.list ? ((await publications.list()) || {})[id] : null;
    if (publication?.live) {
      await publications.unpublish({ id });
      unpublished = true;
    }
  } catch (error) {
    warnings.push(`The public link could not be taken down: ${error?.message || error}`);
  }

  const archived = [];
  if (workspace?.archiveCanvasDocuments) {
    for (const sourceId of [...new Set([id, String(canvasId || "").trim()].filter(Boolean))]) {
      try {
        const result = await workspace.archiveCanvasDocuments(sourceId);
        archived.push(...(Array.isArray(result?.archived) ? result.archived : []));
      } catch (error) {
        warnings.push(`Project Documents for “${sourceId}” could not be archived: ${error?.message || error}`);
      }
    }
  }

  await canvasManager.remove(id);
  return { removed: true, unpublished, archived, warnings };
}
