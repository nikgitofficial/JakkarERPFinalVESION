/** Format a "YYYY-MM-DD" date without any timezone shift. */
export const day = (s: string) =>
  new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString("en-PH", { dateStyle: "medium" });
