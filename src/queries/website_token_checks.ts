import { QueryTypes } from "sequelize";
import { WebsiteTokenCheck, sequelize } from "../models";
import {
  DateRange,
  ReportPeriod,
  bucketedCounts,
  numberify,
  previousRange,
  rangeBounds,
  rangeTotals,
} from "./activityReport";

const TABLE = "website_token_checks";
const METRICS = `CAST(COUNT(*) AS integer) AS checks,
  CAST(COUNT(DISTINCT meter_number) AS integer) AS meters`;
const METRIC_KEYS = ["checks", "meters"];

const create = async (meter_number: string) => {
  const check = await WebsiteTokenCheck.create({ meter_number });

  return check;
};

// Per-meter counts. With `range`, only checks inside it are counted.
const getWebsiteTokenCheckSummary = async (
  page = 1,
  limit = 10,
  exportAll = false,
  range?: DateRange
) => {
  const offset = (page - 1) * limit;
  const where = range
    ? "WHERE created_at >= :rangeStart AND created_at < :rangeEnd"
    : "";
  const bounds = range ? rangeBounds(range) : {};

  const rows = await sequelize.query(
    `SELECT meter_number,
            COUNT(*)          AS number_of_checks,
            MAX(created_at)   AS last_check
     FROM ${TABLE}
     ${where}
     GROUP BY meter_number
     ORDER BY last_check DESC
     ${exportAll ? "" : "LIMIT :limit OFFSET :offset"}`,
    {
      replacements: { ...bounds, ...(exportAll ? {} : { limit, offset }) },
      type: QueryTypes.SELECT,
    }
  );

  const [{ count }] = await sequelize.query<{ count: string }>(
    `SELECT CAST(COUNT(DISTINCT meter_number) AS integer) AS count FROM ${TABLE} ${where}`,
    { replacements: bounds, type: QueryTypes.SELECT }
  );

  return { rows, total: Number(count) };
};

// Checks per day/week/month in `range`, with totals for `range` and for the
// previous period of the same length.
const getWebsiteTokenCheckReport = async (
  period: ReportPeriod,
  range: DateRange
) => {
  const previous = previousRange(range);
  const [buckets, totals, previousTotals] = await Promise.all([
    bucketedCounts(TABLE, METRICS, period, range),
    rangeTotals(TABLE, METRICS, range),
    rangeTotals(TABLE, METRICS, previous),
  ]);

  return {
    period,
    range,
    previous_range: previous,
    totals: numberify(totals, METRIC_KEYS),
    previous_totals: numberify(previousTotals, METRIC_KEYS),
    buckets: (buckets as Record<string, unknown>[]).map((b) =>
      numberify(b, METRIC_KEYS)
    ),
  };
};

export = {
  create,
  getWebsiteTokenCheckSummary,
  getWebsiteTokenCheckReport,
};
