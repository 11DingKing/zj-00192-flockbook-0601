export function getYearMonth(date: Date | string = new Date()): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonths(dateStr: string, months: number): string {
  const d = new Date(dateStr);
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

export function diffDays(dateA: string, dateB: string): number {
  const a = new Date(dateA).getTime();
  const b = new Date(dateB).getTime();
  return Math.floor((a - b) / (1000 * 60 * 60 * 24));
}

export function getNextYearMonths(
  count: number = 6,
  from: string = getYearMonth(),
): string[] {
  const result: string[] = [];
  const [y, m] = from.split("-").map(Number);
  let year = y;
  let month = m - 1;
  for (let i = 0; i < count; i++) {
    const d = new Date(year, month, 1);
    result.push(getYearMonth(d));
    month++;
    if (month > 11) {
      month = 0;
      year++;
    }
  }
  return result;
}

export function success<T>(data?: T, message: string = "success") {
  return { code: 0, message, data };
}

export function fail(message: string, code: number = 1) {
  return { code, message };
}
