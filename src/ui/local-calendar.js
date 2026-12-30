// Calendar values follow the browser device's local time zone.
export function localDay(value = new Date()) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new RangeError("Invalid local day");
  }
  return [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, "0"),
    String(value.getDate()).padStart(2, "0"),
  ].join("-");
}

export function localMidnight(value, nextDay = false) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new RangeError("Invalid local day");
  }
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1000) throw new RangeError("Invalid local day");
  const calendarDay = new Date(0);
  calendarDay.setUTCFullYear(year, month - 1, day);
  if (
    calendarDay.getUTCFullYear() !== year ||
    calendarDay.getUTCMonth() !== month - 1 ||
    calendarDay.getUTCDate() !== day
  ) {
    throw new RangeError("Invalid local day");
  }
  const boundary = new Date(year, month - 1, day + Number(nextDay));
  calendarDay.setUTCDate(calendarDay.getUTCDate() + Number(nextDay));
  const expectedDay = [
    calendarDay.getUTCFullYear(),
    String(calendarDay.getUTCMonth() + 1).padStart(2, "0"),
    String(calendarDay.getUTCDate()).padStart(2, "0"),
  ].join("-");
  if (
    Number.isNaN(boundary.getTime()) ||
    calendarDay.getUTCFullYear() > 9999 ||
    localDay(boundary) !== expectedDay
  )
    throw new RangeError("Invalid local day");
  return boundary.toISOString();
}
