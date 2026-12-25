const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const NAME =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
/** "August 12, 2026", "12 August 2026", and "2026-08-12". */
const DATE = new RegExp(
  `\\b(?:${NAME} (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})|(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${NAME},? (\\d{4})|(\\d{4})-(\\d{2})-(\\d{2}))\\b`,
  "gi",
);
const YEAR_MS = 366 * 86_400_000;

/**
 * Mark the dates of the last year that are over. Pages written before then
 * still call them "next", and a small model believes that, even when it is
 * told today's date.
 */
export function markPast(text: string, now = new Date()): string {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return text.replace(DATE, (found: string, ...parts: (string | undefined)[]) => {
    const [month1, day1, year1, day2, month2, year2, year3, month3, day3] = parts;
    const name = (month1 ?? month2)?.slice(0, 3).toLowerCase();
    const month = name ? MONTHS.indexOf(name) : Number(month3) - 1;
    const time = new Date(
      Number(year1 ?? year2 ?? year3),
      month,
      Number(day1 ?? day2 ?? day3),
    ).getTime();
    return time < today && today - time < YEAR_MS ? `${found} [past]` : found;
  });
}
