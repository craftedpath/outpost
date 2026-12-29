# Map: what exists and how it connects

Question: How should the marketing site be organized?
Shape: map

First screen: the whole structure. For a site, each page is a low-fi wireframe from named blocks, with its path. The page tree comes from edges; links that cross the tree (a call to action to sign up) use `crossLink: true` and `dashed: true`.

Blocks: nav, hero, text, cards, form, image, table, cta, footer, list, pricing, chat. Give hero, form, and cta a short `label`.

Mistakes to avoid: more than about 12 pages on one board, wireframes with every section of the real page (four or five blocks is enough).

```tsx
import { Board } from "orbit/canvas";

export default function SiteMap() {
  return (
    <Board
      id="site-map"
      title="Marketing site map"
      layout="sitemap"
      nodes={[
        { id: "home", label: "Home", path: "/", blocks: ["nav", { type: "hero", label: "Plan work in one place" }, "cards", { type: "cta", label: "Join waitlist" }, "footer"] },
        { id: "product", label: "Product", path: "/product", blocks: ["nav", { type: "hero", label: "Everything your team ships" }, "image", "list", "footer"] },
        { id: "pricing", label: "Pricing", path: "/pricing", blocks: ["nav", { type: "hero", label: "Simple plans" }, "pricing", "footer"] },
        { id: "signup", label: "Sign up", path: "/register", blocks: ["nav", { type: "form", label: "Create account" }, "footer"] },
      ]}
      edges={[
        { from: "home", to: "product" },
        { from: "home", to: "pricing" },
        { from: "pricing", to: "signup" },
        { from: "product", to: "signup", label: "Start free", dashed: true, crossLink: true },
      ]}
    />
  );
}
```

```json
{}
```
