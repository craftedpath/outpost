import { isProofImage } from "./markdownProof.js";

export const IMAGE_GALLERY_TAG = "image-gallery";

function isBlankInline(node) {
  return node.type === "break" || (node.type === "text" && !String(node.value || "").trim());
}

/** Images in a paragraph that holds nothing but images and whitespace, else null. */
function paragraphImages(node) {
  if (node?.type !== "paragraph" || !Array.isArray(node.children)) return null;
  const images = node.children.filter((child) => child.type === "image");
  // Proof keeps its caption and source, which a gallery has no room for, so it always stands alone.
  if (!images.length || images.some(isProofImage)) return null;
  return node.children.every((child) => child.type === "image" || isBlankInline(child)) ? images : null;
}

function groupChildren(parent) {
  if (!Array.isArray(parent?.children)) return;
  const next = [];
  let run = [];
  const flush = () => {
    const images = run.flatMap(paragraphImages);
    if (images.length > 1) {
      next.push({ type: "imageGallery", data: { hName: IMAGE_GALLERY_TAG }, children: images });
    } else {
      next.push(...run);
    }
    run = [];
  };

  for (const child of parent.children) {
    if (paragraphImages(child)) {
      run.push(child);
      continue;
    }
    flush();
    groupChildren(child);
    next.push(child);
  }
  flush();
  parent.children = next;
}

/**
 * Remark plugin: two or more images in a row (one paragraph or back-to-back
 * image-only paragraphs) become one `image-gallery` element, so a batch of
 * generated images shows as a gallery instead of a tall stack.
 */
export function remarkImageGallery() {
  return (tree) => {
    groupChildren(tree);
  };
}
