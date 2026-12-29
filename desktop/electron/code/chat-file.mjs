// Shared by the link renderer and the desktop media handler. Only audio and
// video get stream URLs. A filename alone never grants access to a file.
const mediaTypes = new Map(Object.entries({
  wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac",
  flac: "audio/flac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg",
  weba: "audio/webm", aif: "audio/aiff", aiff: "audio/aiff",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime",
  ogv: "video/ogg", mkv: "video/x-matroska", avi: "video/x-msvideo",
}));

export function chatMediaType(path) {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1];
  return mediaTypes.get(extension?.toLowerCase()) || "";
}

export function chatFileKind(path) {
  const mime = chatMediaType(path);
  if (mime) return mime.split("/")[0];
  if (/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(path)) return "image";
  if (/\.pdf$/i.test(path)) return "pdf";
  // Keep scripts and executable packages in the inspector, even when a
  // generated link has a friendly label.
  if (/\.(app|command|pkg|dmg|exe|bat|cmd|scpt|workflow|jar|shortcut|webloc|url)$/i.test(path)) return "source";
  if (/\.(docx?|xlsx?|pptx?|pages|numbers|key|rtf|od[tsp]|epub|zip|rar|7z|tar|gz|bz2|xz|heic|heif|tiff?|psd|ai|blend|glb|usdz|woff2?|ttf|otf)$/i.test(path)) return "external";
  // Other extensions can be source code or binary assets. Ask the host
  // to sample those before deciding whether the editor can show them.
  if (/\.([cm]?[jt]sx?|html?|css|s[ac]ss|vue|svelte|astro|py|rb|go|rs|php|java|swift|c|cc|cpp|h|hpp|m|mm|sh|bash|zsh|lua|mdx?|txt|json|ya?ml|toml|xml|sql|csv)$/i.test(path)) return "source";
  return "unknown";
}
