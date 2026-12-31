import httpStatus from "http-status";
import { Request, Response } from "express";
import esperanzaPaymentsQueries from "../queries/esperanza_payments";
import paymentsQueries from "../queries/payments";
import { roundMoney } from "../utils/money";
import {
  nairobiDate,
  nairobiDateStart,
  nairobiTimestamp,
} from "../utils/nairobiTime";

// What Esperanza may see: their own earnings and payments. Never add
// customer, meter or staff details, total sales, or void reasons (internal
// notes) here.

const CURRENCY = "KES";
const MAX_DAILY_RANGE_DAYS = 366;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

class BadRequest extends Error {}

const handle =
  (getBody: (req: Request) => Promise<object>) =>
  async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      return res.status(httpStatus.OK).json(await getBody(req));
    } catch (error: any) {
      if (error instanceof BadRequest) {
        return res.status(httpStatus.BAD_REQUEST).json({
          statusCode: httpStatus.BAD_REQUEST,
          message: error.message,
        });
      }
      // Keep internal details out of the response
      console.error("Esperanza partner API error:", error);
      return res.status(httpStatus.INTERNAL_SERVER_ERROR).json({
        statusCode: httpStatus.INTERNAL_SERVER_ERROR,
        message: "Something went wrong. Please try again later.",
      });
    }
  };

const dateParam = (req: Request, name: string): string | undefined => {
  const value = req.query[name];
  if (value === undefined || value === "") return undefined;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00Z`);
    // Rejects dates that don't exist, e.g. 2026-02-30
    if (!isNaN(date.getTime()) && date.toISOString().startsWith(value)) {
      return value;
    }
  }
  throw new BadRequest(`${name} must be a valid date in YYYY-MM-DD format`);
};

const pageParam = (
  req: Request,
  name: string,
  fallback: number,
  max: number
): number => {
  const value = req.query[name];
  if (value === undefined || value === "") return fallback;
  const number = Number(value);
  if (
    typeof value !== "string" ||
    !/^\d+$/.test(value) ||
    number < 1 ||
    number > max
  ) {
    throw new BadRequest(`${name} must be a whole number from 1 to ${max}`);
  }
  return number;
};

const checkOrder = (from?: string, to?: string) => {
  if (from && to && from > to) {
    throw new BadRequest("from can't be after to");
  }
};

const getSummary = handle(async () => {
  const [totalEarned, totalPaid] = await Promise.all([
    paymentsQueries.getEsperanzaTotalToDate(),
    esperanzaPaymentsQueries.getTotalPaid(),
  ]);
  return {
    currency: CURRENCY,
    share_percent: paymentsQueries.ESPERANZA_SHARE_PERCENT,
    earning_since: paymentsQueries.ESPERANZA_START_DATE,
    total_earned: totalEarned,
    total_paid: totalPaid,
    pending_balance: roundMoney(totalEarned - totalPaid),
    as_of: nairobiTimestamp(),
  };
});

const getEarnings = handle(async (req) => {
  const group = req.query.group || "monthly";
  if (group !== "daily" && group !== "monthly") {
    throw new BadRequest("group must be daily or monthly");
  }

  // Defaults: this month so far (daily) or this year so far (monthly)
  const to = dateParam(req, "to") || nairobiDate();
  const from =
    dateParam(req, "from") ||
    (group === "daily" ? `${to.slice(0, 7)}-01` : `${to.slice(0, 4)}-01-01`);
  checkOrder(from, to);

  const days =
    (nairobiDateStart(to).getTime() - nairobiDateStart(from).getTime()) /
      DAY_MS +
    1;
  if (group === "daily" && days > MAX_DAILY_RANGE_DAYS) {
    throw new BadRequest(
      `Daily earnings can cover at most ${MAX_DAILY_RANGE_DAYS} days per request`
    );
  }

  const { earnings, total } = await paymentsQueries.getEsperanzaEarnings(
    group,
    from,
    to
  );
  return { currency: CURRENCY, group, from, to, total_earned: total, earnings };
});

const getPayments = handle(async (req) => {
  const from = dateParam(req, "from");
  const to = dateParam(req, "to");
  checkOrder(from, to);
  const page = pageParam(req, "page", 1, 1000000);
  const limit = pageParam(req, "limit", DEFAULT_LIMIT, MAX_LIMIT);

  const { rows, count } = await esperanzaPaymentsQueries.getAll({
    page,
    limit,
    startDate: from,
    endDate: to,
  });
  return {
    currency: CURRENCY,
    // Voided payments are listed too, so a drop in the total is explained
    payments: rows.map((payment) => ({
      id: payment.id,
      payment_date: nairobiDate(payment.payment_date),
      amount: roundMoney(payment.amount),
      payment_mode: payment.payment_mode,
      reference: payment.reference || null,
      status: payment.is_voided ? "voided" : "paid",
      voided_at: payment.voided_at ? nairobiTimestamp(payment.voided_at) : null,
    })),
    total: count,
    page,
    limit,
  };
});

export = { getSummary, getEarnings, getPayments };
