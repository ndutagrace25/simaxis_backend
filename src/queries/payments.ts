import { Customer, Payment, User } from "../models";
import { Op, fn, col, literal } from "sequelize";
import { roundMoney } from "../utils/money";
import {
  nairobiDateStart,
  nairobiDayStart,
  nairobiYearMonth,
} from "../utils/nairobiTime";

interface PaymentFilters {
  searchTerm?: string;
  page?: number;
  limit?: number;
  exportAll?: boolean;
  startDate?: string;
  endDate?: string;
  // "reversed" = only reversed payments, "active" = only non-reversed
  status?: string;
}

// Reversed payments are kept for the record but never count as revenue.
const NOT_REVERSED = { is_reversed: false };

const reverserInclude = {
  model: User,
  as: "reverser",
  attributes: ["id", "username"],
  include: [{ model: Customer, attributes: ["first_name", "last_name"] }],
};

// Types for API responses
interface RevenueDataPoint {
  period: string;
  revenue: number;
  date: string;
  kplc: number;
  siMaxis: number;
  esperanza: number;
}

// Helper function to calculate revenue split, rounded to cents
const calculateRevenueSplit = (totalRevenue: number) => {
  const kplc = totalRevenue * 0.9; // 90%
  const remaining = totalRevenue * 0.1; // 10%
  const siMaxis = remaining * 0.85; // 85% of 10%
  const esperanza = remaining * 0.15; // 15% of 10%
  return {
    kplc: roundMoney(kplc),
    siMaxis: roundMoney(siMaxis),
    esperanza: roundMoney(esperanza),
  };
};

const getAllPayments = async ({
  searchTerm = "",
  page = 1,
  limit = 10,
  exportAll = false,
  startDate = "",
  endDate = "",
  status = "",
}: PaymentFilters = {}) => {
  const where: any = {};

  if (status === "reversed") {
    where.is_reversed = true;
  } else if (status === "active") {
    where.is_reversed = false;
  }

  if (searchTerm) {
    where[Op.or] = [
      { meter_number: { [Op.iLike]: `%${searchTerm}%` } },
      { phone_number: { [Op.iLike]: `%${searchTerm}%` } },
      { payment_code: { [Op.iLike]: `%${searchTerm}%` } },
    ];
  }

  if (startDate || endDate) {
    const paymentDateFilter: Record<symbol, Date> = {};

    if (startDate) {
      paymentDateFilter[Op.gte] = new Date(`${startDate}T00:00:00.000Z`);
    }

    if (endDate) {
      paymentDateFilter[Op.lte] = new Date(`${endDate}T23:59:59.999Z`);
    }

    where.payment_date = paymentDateFilter;
  }

  const offset = (page - 1) * limit;
  const payments = await Payment.findAndCountAll({
    where,
    include: [reverserInclude],
    distinct: true,
    order: [["created_at", "DESC"]],
    ...(exportAll ? {} : { limit, offset }),
  });
  return payments;
};

const create = async (paymentDetails: {
  id: string;
  phone_number?: string;
  payment_code?: string;
  amount: number;
  payment_date?: Date;
  payment_method?: string;
  customer_id: string;
  meter_number?: string;
  meter_id: string;
}) => {
  const meter = await Payment.create(paymentDetails);

  return meter;
};

// True when an insert failed because this M-Pesa code is already recorded
// (unique index payments_payment_code_unique_active). Safaricom can deliver
// the same callback twice at once; the second copy must not vend a token.
const isDuplicatePaymentCode = (error: any) =>
  error?.name === "SequelizeUniqueConstraintError" ||
  error?.original?.code === "23505" ||
  error?.parent?.code === "23505";

const getPaymentById = async (id: string) =>
  Payment.findByPk(id, { include: [reverserInclude] });

// Marks a payment as reversed. Returns null if it doesn't exist, or the
// unchanged payment (with alreadyReversed) if it was reversed before.
const reversePayment = async (
  id: string,
  reversedBy: string,
  reason: string
) => {
  const payment = await Payment.findByPk(id);
  if (!payment) return null;
  if (payment.is_reversed) return { payment, alreadyReversed: true };

  await payment.update({
    is_reversed: true,
    reversed_at: new Date(),
    reversed_by: reversedBy,
    reversal_reason: reason,
    updated_at: new Date(),
  });

  return { payment: await getPaymentById(id), alreadyReversed: false };
};

const getPaymentByMpesaCode = async (payment_code: string) => {
  const payment = await Payment.findOne({
    where: { payment_code },
  });

  return payment;
};

const getPaymentByMeterNumberAndCode = async (
  meter_number: string,
  payment_code: string
) => {
  const payment = await Payment.findOne({
    where: { meter_number, payment_code },
  });

  return payment;
};

// Get daily revenue for a specific month
const getDailyRevenue = async (
  year: number,
  month: number
): Promise<RevenueDataPoint[]> => {
  // Month is 1-based (1 = January, 12 = December)
  // The database session also runs in Kenya time, so days group the same way.
  const startDate = nairobiDayStart(year, month);
  const endDate = nairobiDayStart(year, month + 1); // exclusive

  const dailyRevenue = await Payment.findAll({
    attributes: [
      [fn("DATE", col("created_at")), "date"],
      [fn("SUM", col("amount")), "revenue"],
      [fn("EXTRACT", literal("DAY FROM created_at")), "day"],
    ],
    where: {
      ...NOT_REVERSED,
      created_at: {
        [Op.gte]: startDate,
        [Op.lt]: endDate,
      },
    },
    group: [
      fn("DATE", col("created_at")),
      fn("EXTRACT", literal("DAY FROM created_at")),
    ],
    order: [[fn("DATE", col("created_at")), "ASC"]],
    raw: true,
  });

  return dailyRevenue.map((item: any) => {
    const totalRev = roundMoney(item.revenue);
    const dataYear = parseInt(String(item.date).substring(0, 4));
    const split = dataYear >= 2025 ? calculateRevenueSplit(totalRev) : { kplc: 0, siMaxis: 0, esperanza: 0 };
    return {
      period: item.day.toString(),
      revenue: totalRev,
      date: item.date,
      kplc: split.kplc,
      siMaxis: split.siMaxis,
      esperanza: split.esperanza,
    };
  });
};

// Get monthly revenue for a specific year
const getMonthlyRevenue = async (year: number): Promise<RevenueDataPoint[]> => {
  const startDate = nairobiDayStart(year);
  const endDate = nairobiDayStart(year + 1); // exclusive

  const monthlyRevenue = await Payment.findAll({
    attributes: [
      [fn("EXTRACT", literal("MONTH FROM created_at")), "month"],
      [fn("SUM", col("amount")), "revenue"],
      [fn("TO_CHAR", col("created_at"), "YYYY-MM"), "date"],
    ],
    where: {
      ...NOT_REVERSED,
      created_at: {
        [Op.gte]: startDate,
        [Op.lt]: endDate,
      },
    },
    group: [
      fn("EXTRACT", literal("MONTH FROM created_at")),
      fn("TO_CHAR", col("created_at"), "YYYY-MM"),
    ],
    order: [[fn("EXTRACT", literal("MONTH FROM created_at")), "ASC"]],
    raw: true,
  });

  const months = [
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
    "Dec",
  ];

  return monthlyRevenue.map((item: any) => {
    const totalRev = roundMoney(item.revenue);
    const dataYear = parseInt(item.date.substring(0, 4));
    const split = dataYear >= 2025 ? calculateRevenueSplit(totalRev) : { kplc: 0, siMaxis: 0, esperanza: 0 };
    return {
      period: months[parseInt(item.month) - 1],
      revenue: totalRev,
      date: item.date,
      kplc: split.kplc,
      siMaxis: split.siMaxis,
      esperanza: split.esperanza,
    };
  });
};

// Get yearly revenue for the last N years
const getYearlyRevenue = async (
  yearsBack: number = 5
): Promise<RevenueDataPoint[]> => {
  const currentYear = nairobiYearMonth().year;
  const startYear = currentYear - yearsBack + 1;
  const startDate = nairobiDayStart(startYear);
  const endDate = nairobiDayStart(currentYear + 1); // exclusive

  const yearlyRevenue = await Payment.findAll({
    attributes: [
      [fn("EXTRACT", literal("YEAR FROM created_at")), "year"],
      [fn("SUM", col("amount")), "revenue"],
    ],
    where: {
      ...NOT_REVERSED,
      created_at: {
        [Op.gte]: startDate,
        [Op.lt]: endDate,
      },
    },
    group: [fn("EXTRACT", literal("YEAR FROM created_at"))],
    order: [[fn("EXTRACT", literal("YEAR FROM created_at")), "ASC"]],
    raw: true,
  });

  return yearlyRevenue.map((item: any) => {
    const totalRev = roundMoney(item.revenue);
    const split = item.year >= 2025 ? calculateRevenueSplit(totalRev) : { kplc: 0, siMaxis: 0, esperanza: 0 };
    return {
      period: item.year.toString(),
      revenue: totalRev,
      date: item.year.toString(),
      kplc: split.kplc,
      siMaxis: split.siMaxis,
      esperanza: split.esperanza,
    };
  });
};

// Esperanza earns a share of payments from this date onwards
const ESPERANZA_START_DATE = "2025-01-01";
const ESPERANZA_SHARE_PERCENT = calculateRevenueSplit(100).esperanza;

// Esperanza's total share to date
const getEsperanzaTotalToDate = async (): Promise<number> => {
  const total = await Payment.sum("amount", {
    where: {
      ...NOT_REVERSED,
      created_at: { [Op.gte]: nairobiDateStart(ESPERANZA_START_DATE) },
    },
  });
  return calculateRevenueSplit(Number(total) || 0).esperanza;
};

// Esperanza's share per day or month between two dates (YYYY-MM-DD, both
// included). Periods without payments are left out. The total is worked out
// from the whole range, so rounded periods may add up to a few cents more or
// less than it.
const getEsperanzaEarnings = async (
  group: "daily" | "monthly",
  from: string,
  to: string
): Promise<{ earnings: { period: string; earned: number }[]; total: number }> => {
  const start = from > ESPERANZA_START_DATE ? from : ESPERANZA_START_DATE;
  // The database session runs in Kenya time
  const period = fn(
    "TO_CHAR",
    col("created_at"),
    group === "daily" ? "YYYY-MM-DD" : "YYYY-MM"
  );
  const rows: any[] = await Payment.findAll({
    attributes: [
      [period, "period"],
      [fn("SUM", col("amount")), "revenue"],
    ],
    where: {
      ...NOT_REVERSED,
      created_at: {
        [Op.gte]: nairobiDateStart(start),
        [Op.lt]: nairobiDateStart(to, 1),
      },
    },
    group: [period as any],
    order: [[period, "ASC"]],
    raw: true,
  });

  const revenue = rows.reduce((sum, row) => sum + (Number(row.revenue) || 0), 0);
  return {
    earnings: rows.map((row) => ({
      period: row.period,
      earned: calculateRevenueSplit(Number(row.revenue) || 0).esperanza,
    })),
    total: calculateRevenueSplit(revenue).esperanza,
  };
};

export = {
  ESPERANZA_SHARE_PERCENT,
  ESPERANZA_START_DATE,
  getEsperanzaEarnings,
  create,
  getAllPayments,
  getPaymentById,
  reversePayment,
  getPaymentByMpesaCode,
  isDuplicatePaymentCode,
  getPaymentByMeterNumberAndCode,
  getDailyRevenue,
  getMonthlyRevenue,
  getYearlyRevenue,
  getEsperanzaTotalToDate,
};
