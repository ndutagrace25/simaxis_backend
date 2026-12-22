import { QueryTypes } from "sequelize";
import { sequelize } from "../models";

// Monthly history for the Predictions page. Months are in Kenya time.
// Only real, non-reversed payments count (amount > 0, not reversed).

interface MonthlyRevenueRow {
  month: string; // YYYY-MM
  revenue: number;
  payments: number;
}

interface MeterMonthRow {
  meter_id: string;
  month: string; // YYYY-MM
}

// Revenue and number of payments per month.
const getMonthlyRevenue = async (): Promise<MonthlyRevenueRow[]> => {
  const rows: any[] = await sequelize.query(
    `SELECT to_char(date_trunc('month', created_at AT TIME ZONE 'Africa/Nairobi'), 'YYYY-MM') AS month,
            COALESCE(SUM(amount), 0)::float AS revenue,
            COUNT(*)::int AS payments
       FROM payments
      WHERE amount > 0 AND is_reversed = false
      GROUP BY 1
      ORDER BY 1`,
    { type: QueryTypes.SELECT }
  );
  return rows.map((r) => ({
    month: r.month,
    revenue: Number(r.revenue) || 0,
    payments: Number(r.payments) || 0,
  }));
};

// Each month in which each meter bought tokens at least once.
const getMeterPaymentMonths = async (): Promise<MeterMonthRow[]> =>
  sequelize.query(
    `SELECT meter_id::text AS meter_id,
            to_char(date_trunc('month', created_at AT TIME ZONE 'Africa/Nairobi'), 'YYYY-MM') AS month
       FROM payments
      WHERE amount > 0 AND is_reversed = false AND meter_id IS NOT NULL
      GROUP BY 1, 2`,
    { type: QueryTypes.SELECT }
  );

export = { getMonthlyRevenue, getMeterPaymentMonths };
