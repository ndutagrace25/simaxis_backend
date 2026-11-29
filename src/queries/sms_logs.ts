import { Op, WhereOptions } from "sequelize";
import { SmsLog, sequelize } from "../models";

interface SmsLogFilters {
  status?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
}

const STATUSES = ["pending", "sending", "sent", "failed"];

// Shared WHERE for the list and the summary. The summary ignores the status
// filter so its counts always show the full picture for the chosen period.
const buildWhere = (filters: SmsLogFilters, includeStatus: boolean) => {
  const where: any = {};

  if (includeStatus && filters.status && STATUSES.includes(filters.status)) {
    where.status = filters.status;
  }

  if (filters.search) {
    const term = `%${filters.search}%`;
    where[Op.or] = [
      { meter_number: { [Op.iLike]: term } },
      { payment_code: { [Op.iLike]: term } },
      { resolved_phone: { [Op.iLike]: term } },
      { original_mobile: { [Op.iLike]: term } },
    ];
  }

  const createdAt: Record<symbol, Date> = {};
  if (filters.startDate) {
    createdAt[Op.gte] = new Date(`${filters.startDate}T00:00:00.000+03:00`);
  }
  if (filters.endDate) {
    createdAt[Op.lte] = new Date(`${filters.endDate}T23:59:59.999+03:00`);
  }
  if (Object.getOwnPropertySymbols(createdAt).length) {
    where.created_at = createdAt;
  }

  return where as WhereOptions;
};

const getSmsLogs = async ({
  filters,
  page = 1,
  limit = 20,
  exportAll = false,
}: {
  filters: SmsLogFilters;
  page?: number;
  limit?: number;
  exportAll?: boolean;
}) => {
  const { rows, count } = await SmsLog.findAndCountAll({
    where: buildWhere(filters, true),
    order: [["created_at", "DESC"]],
    ...(exportAll ? {} : { limit, offset: (page - 1) * limit }),
  });

  return { rows, total: count };
};

const getSmsLogSummary = async (filters: SmsLogFilters) => {
  const where = buildWhere(filters, false);

  const byStatus = (await SmsLog.findAll({
    where,
    attributes: [
      "status",
      [sequelize.fn("COUNT", sequelize.col("id")), "count"],
    ],
    group: ["status"],
    raw: true,
  })) as unknown as { status: string; count: string }[];

  const failureReasons = (await SmsLog.findAll({
    where: { ...(where as any), status: "failed" },
    attributes: [
      "response_code",
      "response_description",
      [sequelize.fn("COUNT", sequelize.col("id")), "count"],
    ],
    group: ["response_code", "response_description"],
    order: [[sequelize.literal("count"), "DESC"]],
    limit: 5,
    raw: true,
  })) as unknown as {
    response_code: string | null;
    response_description: string | null;
    count: string;
  }[];

  // Failed rows that the retry job will still try again.
  const retrying = await SmsLog.count({
    where: {
      ...(where as any),
      status: "failed",
      next_retry_at: { [Op.ne]: null },
    },
  });

  const counts: Record<string, number> = {
    pending: 0,
    sending: 0,
    sent: 0,
    failed: 0,
  };
  for (const row of byStatus) counts[row.status] = Number(row.count);

  return {
    sent: counts.sent,
    // Gave up after all automatic retries; needs "Retry now" or investigation
    failed: counts.failed - retrying,
    // Failed so far, automatic retry still scheduled, or currently sending
    retrying: retrying + counts.pending + counts.sending,
    total: counts.sent + counts.failed + counts.pending + counts.sending,
    failure_reasons: failureReasons.map((r) => ({
      code: r.response_code,
      description: r.response_description,
      count: Number(r.count),
    })),
  };
};

export = {
  getSmsLogs,
  getSmsLogSummary,
};
