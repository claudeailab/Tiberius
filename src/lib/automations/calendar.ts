// Which days a "time" or "days" card is for, beside the days of the week. (No Node imports: the pages describe it too)
import type { CalendarDate } from "@/lib/datetime";

export interface Calendar { days?: number[]; months?: number[]; dates?: number[]; weeks?: "even" | "odd"; on?: string }
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// The week's number in its year (ISO 8601: week 1 has the year's first Thursday)
export function weekOf({ y, m, d }: CalendarDate): number {
  const at = new Date(Date.UTC(y, m - 1, d));
  at.setUTCDate(at.getUTCDate() + 4 - (at.getUTCDay() || 7));
  return Math.ceil(((at.getTime() - Date.UTC(at.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
}
const lastOf = ({ y, m }: CalendarDate) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// weekday: 0 Monday. Everything the card gives must fit; what it leaves out always does
export function isOn(c: Calendar, date: CalendarDate, weekday: number): boolean {
  if (c.on) return c.on === `${date.y}-${String(date.m).padStart(2, "0")}-${String(date.d).padStart(2, "0")}`;
  return (!c.days?.length || c.days.includes(weekday)) && (!c.months?.length || c.months.includes(date.m))
    && (!c.dates?.length || c.dates.includes(date.d) || (c.dates.includes(0) && date.d === lastOf(date)))
    && (!c.weeks || (weekOf(date) % 2 === 0) === (c.weeks === "even"));
}
