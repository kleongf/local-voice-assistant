/** The local date, written so that dates sort as text, such as "2026-12-24". */
export function dayOf(date: Date): string {
  const two = (number: number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The last days up to today, oldest first. */
export function lastDays(count: number, today = new Date()): string[] {
  return Array.from({ length: count }, (_, index) =>
    // At noon, so that a change to summer time cannot skip a day.
    dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - count + 1 + index, 12)),
  );
}
