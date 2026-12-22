import httpStatus from "http-status";
import { Request, Response } from "express";
import predictionsQueries from "../queries/predictions";
import { forecastSeries } from "../utils/forecast";

// A meter is active in a month if it bought tokens in that month or either of
// the two months before it. Three months without buying = inactive.
const ACTIVE_WINDOW_MONTHS = 3;
const HORIZONS = [3, 6, 12];

const addMonths = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

// Today in Kenya time
const kenyaNow = () => new Date(Date.now() + 3 * 3600 * 1000);

const getPredictions = async (req: Request, res: Response) => {
  const requested = Number(req.query?.horizon);
  const horizon = HORIZONS.includes(requested) ? requested : 6;

  try {
    const [revenueRows, meterMonths] = await Promise.all([
      predictionsQueries.getMonthlyRevenue(),
      predictionsQueries.getMeterPaymentMonths(),
    ]);

    const now = kenyaNow();
    const currentMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const firstMonth = [revenueRows[0]?.month, meterMonths[0]?.month]
      .filter(Boolean)
      .sort()[0];

    if (!firstMonth) {
      return res.status(httpStatus.OK).json({
        statusCode: httpStatus.OK,
        horizon,
        history: [],
        current_month: null,
        active_meters: null,
        revenue: null,
      });
    }

    // Every month from the first payment to this month
    const months: string[] = [];
    for (let m = firstMonth; m <= currentMonth; m = addMonths(m, 1)) months.push(m);
    const index = new Map(months.map((m, i) => [m, i]));

    // Which meters bought tokens in each month, and each meter's first month
    const paying: Set<string>[] = months.map(() => new Set());
    const firstSeen = new Map<string, number>();
    for (const row of meterMonths) {
      const i = index.get(row.month);
      if (i === undefined) continue;
      paying[i].add(row.meter_id);
      const prev = firstSeen.get(row.meter_id);
      if (prev === undefined || i < prev) firstSeen.set(row.meter_id, i);
    }

    const active: Set<string>[] = months.map((_, i) => {
      const set = new Set<string>();
      for (let k = Math.max(0, i - ACTIVE_WINDOW_MONTHS + 1); k <= i; k++) {
        paying[k].forEach((id) => set.add(id));
      }
      return set;
    });

    const newCount = months.map(() => 0);
    firstSeen.forEach((i) => newCount[i]++);

    const revenueByMonth = new Map(revenueRows.map((r) => [r.month, r]));

    const rows = months.map((month, i) => {
      let inactive = 0;
      if (i > 0) active[i - 1].forEach((id) => !active[i].has(id) && inactive++);
      return {
        month,
        active_meters: active[i].size,
        paying_meters: paying[i].size,
        new_meters: newCount[i],
        inactive_meters: inactive,
        revenue: Math.round(revenueByMonth.get(month)?.revenue || 0),
        payments: revenueByMonth.get(month)?.payments || 0,
      };
    });

    // The first month is the partial launch month and the current month isn't
    // over yet, so neither is used to train the forecast.
    const current = rows[rows.length - 1].month === currentMonth ? rows[rows.length - 1] : null;
    const history = rows.slice(1, current ? -1 : undefined);

    const historyMonths = history.map((r) => r.month);
    const activeForecast = forecastSeries(
      historyMonths,
      history.map((r) => r.active_meters),
      horizon
    );
    const revenueForecast = forecastSeries(
      historyMonths,
      history.map((r) => r.revenue),
      horizon
    );

    let currentMonthSummary = null;
    if (current) {
      const daysInMonth = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)
      ).getUTCDate();
      const daysElapsed = now.getUTCDate();
      currentMonthSummary = {
        ...current,
        days_elapsed: daysElapsed,
        days_in_month: daysInMonth,
        // straight-line projection of the month so far
        revenue_pace: Math.round((current.revenue / daysElapsed) * daysInMonth),
        predicted_revenue: revenueForecast.forecast[0]?.predicted ?? null,
        predicted_active_meters: activeForecast.forecast[0]?.predicted ?? null,
      };
    }

    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      horizon,
      generated_at: new Date().toISOString(),
      active_window_months: ACTIVE_WINDOW_MONTHS,
      history,
      current_month: currentMonthSummary,
      active_meters: activeForecast,
      revenue: revenueForecast,
    });
  } catch (error: any) {
    console.error("Error building predictions:", error);
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

export = { getPredictions };
