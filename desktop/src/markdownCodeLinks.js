const WEB_URL = /^https?:\/\/[^\s<>`]+$/i;

function linkCodeUrls(parent) {
  if (!Array.isArray(parent?.children) || parent.type === "link" || parent.type === "linkReference") return;
  parent.children = parent.children.map((child) => {
    const url = child.type === "inlineCode" ? String(child.value || "").trim() : "";
    if (WEB_URL.test(url)) return { type: "link", url, title: null, children: [child] };
    linkCodeUrls(child);
    return child;
  });
}

/**
 * Remark plugin: inline code that holds only a web URL, like `http://127.0.0.1:5174/`,
 * becomes a link around that code, so it opens in Outpost's Browser like any other link.
 */
export function remarkCodeLinks() {
  return (tree) => {
    linkCodeUrls(tree);
  };
}
