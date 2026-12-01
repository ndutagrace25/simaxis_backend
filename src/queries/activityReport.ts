import { QueryTypes } from "sequelize";
import { sequelize } from "../models";

// Shared helpers for the website activity reports (token checks and STK
// pushes): counts per day / week / month over a date range, plus the same
// totals for the previous period of equal length so the UI can show whether
// activity is going up or down. All dates are Kenya time.

export type ReportPeriod = "day" | "week" | "month";

const PERIODS: ReportPeriod[] = ["day", "week", "month"];
const TZ = "Africa/Nairobi";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366 * 3;

export interface DateRange {
  startDate: string; // YYYY-MM-DD, inclusive
  endDate: string; // YYYY-MM-DD, inclusive
}

const toDay = (d: Date) => d.toISOString().slice(0, 10);

const addDays = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return toDay(d);
};

const daysBetween = (start: string, end: string) =>
  Math.round(
    (new Date(`${end}T00:00:00Z`).getTime() -
      new Date(`${start}T00:00:00Z`).getTime()) /
      86400000
  );

// Today in Kenya time, as YYYY-MM-DD.
const kenyaToday = () => toDay(new Date(Date.now() + 3 * 3600 * 1000));

export const parsePeriod = (value: unknown): ReportPeriod =>
  PERIODS.includes(value as ReportPeriod) ? (value as ReportPeriod) : "day";

// Validates start_date / end_date query params. Missing values default to the
// last 30 days. Throws a user-facing Error on bad input.
export const parseDateRange = (start: unknown, end: unknown): DateRange => {
  const endDate =
    typeof end === "string" && end ? end : kenyaToday();
  const startDate =
    typeof start === "string" && start ? start : addDays(endDate, -29);

  if (!DATE_PATTERN.test(startDate) || !DATE_PATTERN.test(endDate)) {
    throw new Error("Dates must be in YYYY-MM-DD format.");
  }
  const span = daysBetween(startDate, endDate);
  if (isNaN(span) || span < 0) {
    throw new Error("Start date must be on or before end date.");
  }
  if (span > MAX_RANGE_DAYS) {
    throw new Error("Date range can't be longer than 3 years.");
  }
  return { startDate, endDate };
};

// Bounds as timestamptz literals for the SQL WHERE clause: [start, end).
export const rangeBounds = ({ startDate, endDate }: DateRange) => ({
  rangeStart: `${startDate}T00:00:00+03:00`,
  rangeEnd: `${addDays(endDate, 1)}T00:00:00+03:00`,
});

// The period of equal length immediately before `range`.
export const previousRange = ({ startDate, endDate }: DateRange): DateRange => {
  const length = daysBetween(startDate, endDate) + 1;
  return {
    startDate: addDays(startDate, -length),
    endDate: addDays(startDate, -1),
  };
};

/**
 * Runs `metricsSql` (a comma-separated list of aggregate expressions, e.g.
 * "COUNT(*)::int AS checks") over `table`, bucketed by `period`, filling
 * empty buckets with zeros. `table` and `metricsSql` must be constants from
 * our own code, never user input.
 */
export const bucketedCounts = async (
  table: string,
  metricsSql: string,
  period: ReportPeriod,
  range: DateRange
) => {
  const { rangeStart, rangeEnd } = rangeBounds(range);
  return sequelize.query(
    `WITH buckets AS (
       SELECT generate_series(
         date_trunc('${period}', CAST(:startDate AS timestamp)),
         date_trunc('${period}', CAST(:endDate AS timestamp)),
         INTERVAL '1 ${period}'
       ) AS bucket
     ),
     data AS (
       SELECT date_trunc('${period}', created_at AT TIME ZONE '${TZ}') AS bucket,
              ${metricsSql}
       FROM ${table}
       WHERE created_at >= :rangeStart AND created_at < :rangeEnd
       GROUP BY 1
     )
     SELECT to_char(b.bucket, 'YYYY-MM-DD') AS period_start, d.*
     FROM buckets b
     LEFT JOIN data d ON d.bucket = b.bucket
     ORDER BY b.bucket`,
    {
      replacements: {
        startDate: range.startDate,
        endDate: range.endDate,
        rangeStart,
        rangeEnd,
      },
      type: QueryTypes.SELECT,
    }
  );
};

// One row of totals for `metricsSql` over `range`.
export const rangeTotals = async (
  table: string,
  metricsSql: string,
  range: DateRange
) => {
  const { rangeStart, rangeEnd } = rangeBounds(range);
  const [row] = await sequelize.query(
    `SELECT ${metricsSql}
     FROM ${table}
     WHERE created_at >= :rangeStart AND created_at < :rangeEnd`,
    { replacements: { rangeStart, rangeEnd }, type: QueryTypes.SELECT }
  );
  return row as Record<string, number | string | null>;
};

// Turns nulls (empty buckets) into 0 and numeric strings into numbers.
export const numberify = (
  row: Record<string, unknown>,
  keys: string[]
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === "bucket") continue;
    out[k] = keys.includes(k) ? Number(v ?? 0) : v;
  }
  return out;
};
