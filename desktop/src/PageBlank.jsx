/**
 * What a page shows when it has nothing in it yet: its icon, a short title,
 * one line on what the page is for, and at most one button that starts it.
 * It sits in the middle of the page, as the Schedules page's does.
 */
export function PageBlank({ icon: Icon, title, detail, children = null, className = "" }) {
  return (
    <div className={`page-blank ${className}`.trim()}>
      {Icon ? <Icon size={24} aria-hidden="true" /> : null}
      <strong>{title}</strong>
      <p>{detail}</p>
      {children}
    </div>
  );
}
