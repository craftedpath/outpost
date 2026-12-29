export function SectionHeading({ as = "h2", action = null, className = "", id, children }) {
  const Tag = as;
  return (
    <div className={["section-heading", className].filter(Boolean).join(" ")}>
      <Tag className="section-heading__title" id={id}>{children}</Tag>
      {action}
    </div>
  );
}
