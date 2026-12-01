import { QueryTypes } from "sequelize";
import { WebsiteStkPush, sequelize } from "../models";
import { WebsiteStkPushStatus } from "../models/website_stk_pushes";
import {
  DateRange,
  ReportPeriod,
  bucketedCounts,
  numberify,
  previousRange,
  rangeBounds,
  rangeTotals,
} from "./activityReport";

const TABLE = "website_stk_pushes";
// Per-meter metrics; the report adds a distinct-meter count on top.
const PER_METER_METRICS = `CAST(COUNT(*) AS integer) AS requests,
  CAST(COUNT(*) FILTER (WHERE status IN ('sent', 'paid', 'not_paid')) AS integer) AS prompts_sent,
  CAST(COUNT(*) FILTER (WHERE status = 'paid') AS integer) AS paid,
  CAST(COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0) AS float) AS amount_paid`;
const METRICS = `${PER_METER_METRICS},
  CAST(COUNT(DISTINCT meter_number) AS integer) AS meters`;
const METRIC_KEYS = ["requests", "prompts_sent", "paid", "amount_paid", "meters"];

const create = async (data: {
  meter_number: string;
  phone?: string | null;
  amount: number;
  status: WebsiteStkPushStatus;
  reason?: string | null;
  checkout_request_id?: string | null;
}) => WebsiteStkPush.create(data);

const getById = async (id: string) =>
  WebsiteStkPush.findByPk(id, {
    attributes: ["id", "status", "result_desc", "amount", "meter_number"],
  });

// Records the outcome from Safaricom's STK callback. No-op for STK pushes
// that didn't come from the website (e.g. the dashboard's Pay button).
const recordCallbackResult = async (
  checkout_request_id: string,
  result: { paid: boolean; mpesa_receipt?: string | null; result_desc?: string | null }
) => {
  const [updated] = await WebsiteStkPush.update(
    {
      status: result.paid ? "paid" : "not_paid",
      mpesa_receipt: result.mpesa_receipt ?? null,
      result_desc: result.result_desc ? String(result.result_desc).slice(0, 255) : null,
    },
    { where: { checkout_request_id } }
  );
  return updated;
};

// Per-meter counts inside `range` (all time when `range` is undefined).
const getWebsiteStkPushSummary = async (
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
            ${PER_METER_METRICS},
            MAX(created_at) AS last_request
     FROM ${TABLE}
     ${where}
     GROUP BY meter_number
     ORDER BY last_request DESC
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

  return {
    rows: (rows as Record<string, unknown>[]).map((r) =>
      numberify(r, METRIC_KEYS)
    ),
    total: Number(count),
  };
};

const getWebsiteStkPushReport = async (period: ReportPeriod, range: DateRange) => {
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
  getById,
  recordCallbackResult,
  getWebsiteStkPushSummary,
  getWebsiteStkPushReport,
};
