import { Op, WhereOptions } from "sequelize";
import { SmsLog, sequelize } from "../models";
import { FINAL_DELIVERY_STATUSES } from "../utils/tokenSms";

const NOT_DELIVERED_STATUSES = FINAL_DELIVERY_STATUSES.filter(
  (s) => s !== "DeliveredToTerminal"
);

interface SmsLogFilters {
  status?: string;
  delivery?: string;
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

  // Delivery filter only applies to the main list (summary shows all).
  if (includeStatus && filters.delivery) {
    if (filters.delivery === "delivered") {
      where.status = "sent";
      where.delivery_status = "DeliveredToTerminal";
    } else if (filters.delivery === "blocked") {
      where.status = "sent";
      where.delivery_status = "SenderName Blacklisted";
    } else if (filters.delivery === "not_delivered") {
      where.status = "sent";
      where.delivery_status = { [Op.in]: NOT_DELIVERED_STATUSES };
    } else if (filters.delivery === "awaiting") {
      where.status = "sent";
      where.delivery_status = {
        [Op.or]: [null, { [Op.notIn]: FINAL_DELIVERY_STATUSES }],
      };
    }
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

  const deliveryRows = (await SmsLog.findAll({
    where: { ...(where as any), status: "sent" },
    attributes: [
      "delivery_status",
      [sequelize.fn("COUNT", sequelize.col("id")), "count"],
    ],
    group: ["delivery_status"],
    raw: true,
  })) as unknown as { delivery_status: string | null; count: string }[];

  let delivered = 0;
  let blocked = 0;
  let notDelivered = 0;
  const deliveryBreakdown: { status: string; count: number }[] = [];
  for (const row of deliveryRows) {
    const count = Number(row.count);
    if (row.delivery_status === "DeliveredToTerminal") delivered += count;
    else if (row.delivery_status && NOT_DELIVERED_STATUSES.includes(row.delivery_status)) {
      notDelivered += count;
      if (row.delivery_status === "SenderName Blacklisted") blocked += count;
    }
    if (row.delivery_status) {
      deliveryBreakdown.push({ status: row.delivery_status, count });
    }
  }
  deliveryBreakdown.sort((a, b) => b.count - a.count);

  return {
    // Delivery outcome of messages Advanta accepted
    delivered,
    not_delivered: notDelivered,
    blocked,
    awaiting_report: counts.sent - delivered - notDelivered,
    delivery_breakdown: deliveryBreakdown,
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
