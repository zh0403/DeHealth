import { AdaptivePlanCycle } from "@dehealth/shared";
import {
  formatLocalCalendarDateKey,
  makeDailyProofSignedKey
} from "../storage/adaptiveStorage";

export const MONDAY_FIRST_WEEKDAY_LABELS = [
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun"
] as const;

export type MondayFirstWeekdayLabel =
  (typeof MONDAY_FIRST_WEEKDAY_LABELS)[number];

const MONTH_SHORT_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec"
] as const;

const MONTH_LONG_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December"
] as const;

export interface CalendarYearMonth {
  readonly year: number;
  readonly month: number; // 0-indexed (0 = Jan, 11 = Dec)
}

export interface ParsedCalendarDate {
  readonly year: number;
  readonly month: number; // 0-indexed
  readonly day: number; // 1..31
}

export interface CadenceCalendarCell {
  readonly date: string; // YYYY-MM-DD
  readonly dayOfMonth: number;
  readonly weekdayLabel: MondayFirstWeekdayLabel;
  readonly isCurrentMonth: boolean;
  readonly isToday: boolean;
  readonly isCompleted: boolean;
  readonly isCycleStart: boolean;
  readonly isFuture: boolean;
}

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseCalendarDateKey(
  dateKey: string
): ParsedCalendarDate | null {
  const match = DATE_KEY_PATTERN.exec(dateKey.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(monthIndex) ||
    !Number.isInteger(day) ||
    monthIndex < 0 ||
    monthIndex > 11 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const verify = new Date(year, monthIndex, day, 12, 0, 0);
  if (
    verify.getFullYear() !== year ||
    verify.getMonth() !== monthIndex ||
    verify.getDate() !== day
  ) {
    return null;
  }
  return { year, month: monthIndex, day };
}

export function formatCalendarDateKey(
  year: number,
  month: number,
  day: number
): string {
  const d = new Date(year, month, day, 12, 0, 0);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dom = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dom}`;
}

export function formatShortMonthDay(dateKey: string): string {
  const parsed = parseCalendarDateKey(dateKey);
  if (!parsed) {
    return dateKey;
  }
  const monthShort = MONTH_SHORT_NAMES[parsed.month] ?? "Jan";
  return `${monthShort} ${parsed.day}`;
}

export function formatMonthYearLabel(year: number, month: number): string {
  const safeMonth = ((month % 12) + 12) % 12;
  const monthName = MONTH_LONG_NAMES[safeMonth] ?? "January";
  return `${monthName} ${year}`;
}

export function shiftCalendarMonth(
  year: number,
  month: number,
  deltaMonths: number
): CalendarYearMonth {
  const shifted = new Date(year, month + deltaMonths, 1, 12, 0, 0);
  return {
    year: shifted.getFullYear(),
    month: shifted.getMonth()
  };
}

/**
 * Shifts a calendar anchor (`YYYY-MM-DD`, `Date`, or epoch ms) cleanly by
 * `deltaWeeks * 7` local calendar days across month and year boundaries.
 */
export function shiftCalendarWeek(
  anchorDateKeyOrDate: string | Date | number,
  deltaWeeks: number
): string {
  let baseDate: Date;
  if (typeof anchorDateKeyOrDate === "string") {
    const parsed = parseCalendarDateKey(anchorDateKeyOrDate);
    if (parsed) {
      baseDate = new Date(parsed.year, parsed.month, parsed.day, 12, 0, 0);
    } else {
      const fallback = parseCalendarDateKey(formatLocalCalendarDateKey(Date.now()));
      baseDate = fallback
        ? new Date(fallback.year, fallback.month, fallback.day, 12, 0, 0)
        : new Date();
    }
  } else if (anchorDateKeyOrDate instanceof Date) {
    baseDate = new Date(
      anchorDateKeyOrDate.getFullYear(),
      anchorDateKeyOrDate.getMonth(),
      anchorDateKeyOrDate.getDate(),
      12,
      0,
      0
    );
  } else {
    const parsed = parseCalendarDateKey(
      formatLocalCalendarDateKey(anchorDateKeyOrDate)
    );
    baseDate = parsed
      ? new Date(parsed.year, parsed.month, parsed.day, 12, 0, 0)
      : new Date(anchorDateKeyOrDate);
  }

  const safeDeltaWeeks = Number.isFinite(deltaWeeks)
    ? Math.trunc(deltaWeeks)
    : 0;
  const shifted = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() + safeDeltaWeeks * 7,
    12,
    0,
    0
  );
  return formatCalendarDateKey(
    shifted.getFullYear(),
    shifted.getMonth(),
    shifted.getDate()
  );
}

function formatCalendarDateDmy(dateKey: string): string {
  const parsed = parseCalendarDateKey(dateKey);
  if (!parsed) {
    return dateKey;
  }
  const dd = String(parsed.day).padStart(2, "0");
  const mm = String(parsed.month + 1).padStart(2, "0");
  const yyyy = String(parsed.year).padStart(4, "0");
  return `${dd} ${mm} ${yyyy}`;
}

/**
 * Formats a Monday–Sunday week range strictly as `DD MM YYYY - DD MM YYYY`
 * (e.g. `"30 11 2026 - 06 12 2026"` or `"28 12 2026 - 03 01 2027"`).
 */
export function formatWeekRangeLabel(
  weekCells: readonly Pick<CadenceCalendarCell, "date">[]
): string {
  if (weekCells.length === 0) {
    return "";
  }
  const first = weekCells[0]!;
  const last = weekCells[weekCells.length - 1]!;
  const startLabel = formatCalendarDateDmy(first.date);
  const endLabel = formatCalendarDateDmy(last.date);
  if (first.date === last.date) {
    return startLabel;
  }
  return `${startLabel} - ${endLabel}`;
}

/**
 * Resolves the canonical `YYYY-MM-DD` start date key for an `AdaptivePlanCycle`,
 * preferring `dailyPlans[0].date` when valid and falling back to local calendar
 * formatting of `cycle.startDateMs`.
 */
export function resolveCycleStartDateKey(cycle: AdaptivePlanCycle): string {
  const firstPlanDate = cycle.dailyPlans[0]?.date;
  if (typeof firstPlanDate === "string" && parseCalendarDateKey(firstPlanDate)) {
    return firstPlanDate.trim();
  }
  return formatLocalCalendarDateKey(cycle.startDateMs);
}

/**
 * Collects the set of `YYYY-MM-DD` dates that have a completed day plan or a
 * signed daily proof entry in `proofSignedMap`.
 */
export function collectCompletedDateKeys(
  cycle: AdaptivePlanCycle,
  proofSignedMap?: Readonly<Record<string, boolean>>
): ReadonlySet<string> {
  const completed = new Set<string>();
  const trimmedCycleId = cycle.id.trim();

  for (let idx = 0; idx < cycle.dailyPlans.length; idx += 1) {
    const plan = cycle.dailyPlans[idx];
    if (!plan) {
      continue;
    }
    const dayIndex = plan.dayNumber - 1;
    const proofKey =
      dayIndex >= 0 && trimmedCycleId.length > 0
        ? makeDailyProofSignedKey(trimmedCycleId, dayIndex)
        : "";
    const isCompleted =
      plan.completed ||
      (proofKey.length > 0 && proofSignedMap?.[proofKey] === true);
    if (isCompleted && parseCalendarDateKey(plan.date)) {
      completed.add(plan.date.trim());
    }
  }

  return completed;
}

/**
 * Builds the 7-day Monday-first (`Mon`–`Sun`) calendar row containing
 * `anchorDateKey` (defaulting to `nowMs` in the device's local calendar).
 * `isToday` and `isFuture` are always evaluated relative to `nowMs`.
 */
export function buildMondayFirstWeekGrid(
  cycle: AdaptivePlanCycle,
  nowMs: number,
  proofSignedMap?: Readonly<Record<string, boolean>>,
  anchorDateKey?: string
): readonly CadenceCalendarCell[] {
  const todayKey = formatLocalCalendarDateKey(nowMs);
  const resolvedAnchorKey =
    typeof anchorDateKey === "string" && parseCalendarDateKey(anchorDateKey)
      ? anchorDateKey.trim()
      : todayKey;
  const parsedAnchor = parseCalendarDateKey(resolvedAnchorKey);
  const baseDate = parsedAnchor
    ? new Date(parsedAnchor.year, parsedAnchor.month, parsedAnchor.day, 12, 0, 0)
    : new Date(nowMs);

  const mondayOffset = (baseDate.getDay() + 6) % 7;
  const completedDates = collectCompletedDateKeys(cycle, proofSignedMap);
  const cycleStartDateKey = resolveCycleStartDateKey(cycle);

  const cells: CadenceCalendarCell[] = [];
  for (let i = 0; i < 7; i += 1) {
    const cellDate = new Date(
      baseDate.getFullYear(),
      baseDate.getMonth(),
      baseDate.getDate() - mondayOffset + i,
      12,
      0,
      0
    );
    const dateKey = formatCalendarDateKey(
      cellDate.getFullYear(),
      cellDate.getMonth(),
      cellDate.getDate()
    );
    cells.push({
      date: dateKey,
      dayOfMonth: cellDate.getDate(),
      weekdayLabel: MONDAY_FIRST_WEEKDAY_LABELS[i]!,
      isCurrentMonth: cellDate.getMonth() === baseDate.getMonth(),
      isToday: dateKey === todayKey,
      isCompleted: completedDates.has(dateKey),
      isCycleStart: dateKey === cycleStartDateKey,
      isFuture: dateKey > todayKey
    });
  }

  return cells;
}

/**
 * Builds a Monday-first (`Mon`–`Sun`) 7-column calendar month matrix (4–6 rows)
 * for `(year, month)` with completion, today, cycle-start, and future flags.
 */
export function buildMondayFirstMonthGrid(params: {
  readonly year: number;
  readonly month: number;
  readonly cycle: AdaptivePlanCycle;
  readonly nowMs: number;
  readonly proofSignedMap?: Readonly<Record<string, boolean>>;
}): readonly (readonly CadenceCalendarCell[])[] {
  const todayKey = formatLocalCalendarDateKey(params.nowMs);
  const completedDates = collectCompletedDateKeys(
    params.cycle,
    params.proofSignedMap
  );
  const cycleStartDateKey = resolveCycleStartDateKey(params.cycle);

  const firstOfMonth = new Date(params.year, params.month, 1, 12, 0, 0);
  const leadingOffset = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(params.year, params.month + 1, 0, 12, 0, 0).getDate();
  const totalRows = Math.ceil((leadingOffset + daysInMonth) / 7);

  const rows: CadenceCalendarCell[][] = [];
  for (let row = 0; row < totalRows; row += 1) {
    const weekRow: CadenceCalendarCell[] = [];
    for (let col = 0; col < 7; col += 1) {
      const dayOffset = row * 7 + col - leadingOffset;
      const cellDate = new Date(
        params.year,
        params.month,
        1 + dayOffset,
        12,
        0,
        0
      );
      const dateKey = formatCalendarDateKey(
        cellDate.getFullYear(),
        cellDate.getMonth(),
        cellDate.getDate()
      );
      weekRow.push({
        date: dateKey,
        dayOfMonth: cellDate.getDate(),
        weekdayLabel: MONDAY_FIRST_WEEKDAY_LABELS[col]!,
        isCurrentMonth:
          cellDate.getFullYear() === params.year &&
          cellDate.getMonth() === params.month,
        isToday: dateKey === todayKey,
        isCompleted: completedDates.has(dateKey),
        isCycleStart: dateKey === cycleStartDateKey,
        isFuture: dateKey > todayKey
      });
    }
    rows.push(weekRow);
  }

  return rows;
}
