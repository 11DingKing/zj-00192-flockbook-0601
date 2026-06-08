export function getYearMonth(date: Date | string = new Date()): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function getMonthDateRange(yearMonth: string): {
  start: string;
  end: string;
} {
  const [y, m] = yearMonth.split("-").map(Number);
  const year = y;
  const month = m - 1;
  const startDay = String(1).padStart(2, "0");
  const start = `${year}-${String(month + 1).padStart(2, "0")}-${startDay}`;
  const lastDay = new Date(year, month + 1, 0).getDate();
  const end = `${year}-${String(month + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return { start, end };
}

export function getNextMonthDay1(yearMonth: string): string {
  const [y, m] = yearMonth.split("-").map(Number);
  const year = y;
  const month = m;
  return `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

export function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  return formatDate(date);
}

export function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  date.setMonth(date.getMonth() + months);
  return formatDate(date);
}

export function diffDays(dateA: string, dateB: string): number {
  const [ay, am, ad] = dateA.split("-").map(Number);
  const [by, bm, bd] = dateB.split("-").map(Number);
  const a = new Date(ay, am - 1, ad).getTime();
  const b = new Date(by, bm - 1, bd).getTime();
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
