/**
 * One usage limit as a labeled bar: name and amount on top, a filled track
 * that turns amber near the limit and red at it, then a quiet reset note.
 * Rows without a percent (plain spend) render the text lines only.
 */
export function UsageMeter({ row, compact = false }) {
  const hasBar = row.percent != null;
  return (
    <div className={`usage-meter is-${row.tone || "neutral"}${compact ? " is-compact" : ""}`}>
      <div className="usage-meter__line">
        <span className="usage-meter__name">{row.name}</span>
        <span className="usage-meter__value">{row.value}</span>
      </div>
      {hasBar && (
        <div
          className="usage-meter__track"
          role="meter"
          aria-label={row.name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={row.percent}
          aria-valuetext={`${row.value}${row.note ? `, ${row.note}` : ""}`}
        >
          <span className="usage-meter__fill" style={{ width: `${Math.max(row.percent, row.percent > 0 ? 2 : 0)}%` }} />
        </div>
      )}
      {row.note && <span className="usage-meter__note">{row.note}</span>}
    </div>
  );
}

const SKELETON_NAME_WIDTHS = [84, 72, 92];
const SKELETON_NOTE_WIDTHS = [64, 78, 58];

/** A grey block the size of the text it stands in for. */
export function UsageSkeletonBlock({ width, height = 9, row = 0 }) {
  return <span className="usage-skeleton" style={{ width, height, "--row": row }} aria-hidden="true" />;
}

/**
 * Stand-in meters shaped like the real compact rows, shown while a provider's
 * first usage check runs. One shimmer passes down through them.
 */
export function UsageMeterSkeleton({ count = 2 }) {
  return (
    <div className="usage-meter-list is-compact is-skeleton" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="usage-meter is-compact">
          <div className="usage-meter__line">
            <UsageSkeletonBlock width={SKELETON_NAME_WIDTHS[index % 3]} row={index} />
            <UsageSkeletonBlock width={46} row={index} />
          </div>
          <span className="usage-meter__track usage-skeleton" style={{ "--row": index }} />
          <UsageSkeletonBlock width={SKELETON_NOTE_WIDTHS[index % 3]} height={8} row={index} />
        </div>
      ))}
    </div>
  );
}

export function UsageMeterList({ rows, compact = false }) {
  if (!rows?.length) return null;
  return (
    <div className={`usage-meter-list${compact ? " is-compact" : ""}`}>
      {rows.map((row) => <UsageMeter key={row.id} row={row} compact={compact} />)}
    </div>
  );
}
