function dayStamp(value) {
  const stamp = String(value || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(stamp) ? stamp : "";
}

function utcDay(stamp) {
  const [year, month, day] = stamp.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

function isoWeekStart(stamp) {
  const time = utcDay(stamp);
  const weekday = new Date(time).getUTCDay();
  const daysFromMonday = weekday === 0 ? 6 : weekday - 1;
  return new Date(time - daysFromMonday * 86400000).toISOString().slice(0, 10);
}

function isoWeekEnd(stamp) {
  return new Date(utcDay(isoWeekStart(stamp)) + 6 * 86400000).toISOString().slice(0, 10);
}

export function isDueThisWeek(dueDate, todayIso) {
  const due = dayStamp(dueDate);
  const today = dayStamp(todayIso);
  if (!due || !today) {
    return false;
  }
  return due >= isoWeekStart(today) && due <= isoWeekEnd(today);
}

export function isTodayPriorityItem(item, todayIso = "") {
  if (item?.isOverdue || item?.isDueToday || item?.isDueThisWeek) {
    return true;
  }
  return isDueThisWeek(item?.dueDate, todayIso);
}

export function todayPriorityItems(items, todayIso = "") {
  return (items || []).filter((item) => isTodayPriorityItem(item, todayIso));
}

export function groupTodayItemsByProject(items) {
  const groups = new Map();
  for (const item of items || []) {
    const id = item.project?.id || "none";
    const current = groups.get(id);
    if (current) {
      current.items.push(item);
      continue;
    }
    groups.set(id, {
      id,
      title: item.project?.name || "No project",
      project: item.project || null,
      items: [item],
    });
  }

  return [...groups.values()].sort((left, right) => {
    if (Boolean(left.project) !== Boolean(right.project)) {
      return left.project ? -1 : 1;
    }
    const leftPriority = Math.min(...left.items.map((item) => Number(item.priority ?? 9)));
    const rightPriority = Math.min(...right.items.map((item) => Number(item.priority ?? 9)));
    if (leftPriority !== rightPriority) {
      return leftPriority - rightPriority;
    }
    return left.title.localeCompare(right.title);
  });
}
