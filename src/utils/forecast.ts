// Monthly forecasting for the Predictions page.
//
// How it stays accurate as the business changes:
// 1. Each candidate method is re-tuned on all data up to the latest complete
//    month, so every new month of data changes the forecast.
// 2. Backtest: for each of the last BACKTEST_MONTHS months, the method is fitted
//    only on the data before that month and asked to predict it. Comparing
//    those predictions with what really happened gives an honest accuracy.
// 3. The method with the smallest recent error is used.
// 4. If its recent predictions were consistently too low or too high, the
//    forecast is scaled to correct for it (bias correction).
//
// All methods work on log values, so growth is treated as a percentage
// (e.g. +5% a month) rather than a fixed amount, and forecasts stay positive.

export interface ForecastPoint {
  month: string; // YYYY-MM
  predicted: number;
  lower: number;
  upper: number;
}

export interface BacktestPoint {
  month: string;
  predicted: number;
  actual: number;
  error_pct: number; // (actual - predicted) / actual * 100
}

export interface ForecastResult {
  method: { key: string; name: string; description: string };
  forecast: ForecastPoint[];
  backtest: BacktestPoint[];
  accuracy: {
    // average size of the backtest errors, in % of the actual value
    mean_abs_error_pct: number | null;
    // share of backtest months where the actual fell inside the range
    within_range_pct: number | null;
    // "good" | "fair" | "poor" | "not_enough_data"
    rating: string;
  };
  adjustment: {
    factor: number; // 1 = no adjustment
    reason: string | null;
  };
  candidates: { key: string; name: string; mean_abs_error_pct: number | null }[];
}

const BACKTEST_MONTHS = 6;
const MIN_TRAINING_MONTHS = 6;
// 80% range
const Z_80 = 1.2816;

type Fitted = {
  // forecast `h` months after the end of the training data (log scale)
  forecast: (h: number) => number;
  // one-step-ahead errors on the training data (log scale)
  residuals: number[];
};

interface Method {
  key: string;
  name: string;
  description: string;
  minPoints: number;
  fit: (y: number[]) => Fitted;
}

// Holt's linear trend with damping, parameters chosen by grid search on the
// one-step-ahead errors. Damping (phi < 1) slowly flattens the trend so the
// forecast doesn't assume today's growth rate lasts forever.
const fitDampedHolt = (y: number[]): Fitted => {
  const alphas = [0.2, 0.35, 0.5, 0.65, 0.8, 0.95];
  const betas = [0.05, 0.1, 0.2, 0.3, 0.45];
  const phis = [0.8, 0.88, 0.94, 0.98];
  let best: { sse: number; level: number; trend: number; phi: number; res: number[] } | null =
    null;

  for (const alpha of alphas) {
    for (const beta of betas) {
      for (const phi of phis) {
        let level = y[0];
        let trend = y.length > 1 ? y[1] - y[0] : 0;
        let sse = 0;
        const res: number[] = [];
        for (let t = 1; t < y.length; t++) {
          const prediction = level + phi * trend;
          const error = y[t] - prediction;
          if (t >= 2) {
            sse += error * error;
            res.push(error);
          }
          const prevLevel = level;
          level = alpha * y[t] + (1 - alpha) * (level + phi * trend);
          trend = beta * (level - prevLevel) + (1 - beta) * phi * trend;
        }
        if (!best || sse < best.sse) best = { sse, level, trend, phi, res };
      }
    }
  }

  const { level, trend, phi, res } = best!;
  return {
    forecast: (h) => {
      let damp = 0;
      for (let i = 1; i <= h; i++) damp += Math.pow(phi, i);
      return level + damp * trend;
    },
    residuals: res,
  };
};

// Recent growth rate: the average month-on-month growth of the last 6 months,
// fading out gradually.
const fitRecentGrowth = (y: number[]): Fitted => {
  const window = Math.min(6, y.length - 1);
  const growths: number[] = [];
  for (let t = y.length - window; t < y.length; t++) growths.push(y[t] - y[t - 1]);
  const growth = growths.reduce((a, b) => a + b, 0) / growths.length;
  const phi = 0.9;

  const res: number[] = [];
  for (let t = 3; t < y.length; t++) {
    const g = (y[t - 1] - y[t - 3]) / 2;
    res.push(y[t] - (y[t - 1] + g));
  }

  return {
    forecast: (h) => {
      let damp = 0;
      for (let i = 1; i <= h; i++) damp += Math.pow(phi, i);
      return y[y.length - 1] + damp * growth;
    },
    residuals: res,
  };
};

// Straight-line trend (in % terms) through the last 12 months.
const fitTrendLine = (y: number[]): Fitted => {
  const window = Math.min(12, y.length);
  const ys = y.slice(-window);
  const xs = ys.map((_, i) => i);
  const meanX = xs.reduce((a, b) => a + b, 0) / window;
  const meanY = ys.reduce((a, b) => a + b, 0) / window;
  let num = 0;
  let den = 0;
  for (let i = 0; i < window; i++) {
    num += (xs[i] - meanX) * (ys[i] - meanY);
    den += (xs[i] - meanX) ** 2;
  }
  const slope = den ? num / den : 0;
  const intercept = meanY - slope * meanX;
  const res = ys.map((v, i) => v - (intercept + slope * i));

  return {
    forecast: (h) => intercept + slope * (window - 1 + h),
    residuals: res,
  };
};

const METHODS: Method[] = [
  {
    key: "damped_trend",
    name: "Smoothed trend",
    description:
      "Follows the recent level and growth, giving more weight to recent months, and gradually slows the growth rate.",
    minPoints: 4,
    fit: fitDampedHolt,
  },
  {
    key: "recent_growth",
    name: "Recent growth rate",
    description:
      "Continues the average monthly growth of the last 6 months, fading it out slowly.",
    minPoints: 3,
    fit: fitRecentGrowth,
  },
  {
    key: "trend_line",
    name: "12-month trend line",
    description: "Extends the steady growth line through the last 12 months.",
    minPoints: 4,
    fit: fitTrendLine,
  },
];

const toLog = (v: number) => Math.log(Math.max(v, 0) + 1);
const fromLog = (v: number) => Math.max(Math.exp(v) - 1, 0);

const addMonths = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

const std = (values: number[]) => {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(
    values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1)
  );
};

const round = (v: number, digits = 0) => {
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
};

// Backtest one method: predict each of the last `months` months using only
// the data before it.
const backtestMethod = (
  method: Method,
  values: number[],
  months: string[],
  count: number
): BacktestPoint[] => {
  const points: BacktestPoint[] = [];
  for (let t = values.length - count; t < values.length; t++) {
    if (t < Math.max(MIN_TRAINING_MONTHS, method.minPoints)) continue;
    const fitted = method.fit(values.slice(0, t).map(toLog));
    const predicted = fromLog(fitted.forecast(1));
    const actual = values[t];
    points.push({
      month: months[t],
      predicted,
      actual,
      error_pct: actual > 0 ? ((actual - predicted) / actual) * 100 : 0,
    });
  }
  return points;
};

// Recent months count more when comparing methods.
const weightedMeanAbsError = (points: BacktestPoint[]) => {
  if (!points.length) return null;
  let total = 0;
  let weights = 0;
  points.forEach((p, i) => {
    const w = 1 + i / points.length;
    total += Math.abs(p.error_pct) * w;
    weights += w;
  });
  return total / weights;
};

// If the last three backtest predictions were all too low (or all too high),
// scale the forecast by their average miss, capped at ±15%.
const biasAdjustment = (points: BacktestPoint[]) => {
  const recent = points.slice(-3).filter((p) => p.predicted > 0 && p.actual > 0);
  if (recent.length < 3) return { factor: 1, reason: null as string | null };
  const ratios = recent.map((p) => p.actual / p.predicted);
  const allLow = ratios.every((r) => r > 1);
  const allHigh = ratios.every((r) => r < 1);
  if (!allLow && !allHigh) return { factor: 1, reason: null };

  const geoMean = Math.exp(
    ratios.reduce((a, r) => a + Math.log(r), 0) / ratios.length
  );
  const factor = Math.min(1.15, Math.max(0.85, geoMean));
  if (Math.abs(factor - 1) < 0.01) return { factor: 1, reason: null };

  const pct = round(Math.abs(factor - 1) * 100, 1);
  return {
    factor,
    reason: allLow
      ? `The last 3 months came in higher than predicted, so the forecast has been raised by ${pct}%.`
      : `The last 3 months came in lower than predicted, so the forecast has been lowered by ${pct}%.`,
  };
};

const ratingFor = (mae: number | null) => {
  if (mae === null) return "not_enough_data";
  if (mae <= 10) return "good";
  if (mae <= 20) return "fair";
  return "poor";
};

/**
 * Forecast a monthly series.
 * @param months  YYYY-MM labels of complete months, oldest first
 * @param values  value for each month
 * @param horizon how many months ahead to forecast
 */
export const forecastSeries = (
  months: string[],
  values: number[],
  horizon: number
): ForecastResult => {
  const usable = METHODS.filter((m) => values.length >= m.minPoints);
  const backtestCount = Math.min(
    BACKTEST_MONTHS,
    Math.max(0, values.length - MIN_TRAINING_MONTHS)
  );

  const scored = usable.map((method) => {
    const points = backtestMethod(method, values, months, backtestCount);
    return { method, points, score: weightedMeanAbsError(points) };
  });

  // Best recent accuracy wins; fall back to the smoothed trend
  const chosen =
    scored
      .filter((s) => s.score !== null)
      .sort((a, b) => (a.score as number) - (b.score as number))[0] ||
    scored[0];

  if (!chosen) {
    return {
      method: { key: "none", name: "Not enough data", description: "" },
      forecast: [],
      backtest: [],
      accuracy: { mean_abs_error_pct: null, within_range_pct: null, rating: "not_enough_data" },
      adjustment: { factor: 1, reason: null },
      candidates: [],
    };
  }

  const adjustment = biasAdjustment(chosen.points);
  const fitted = chosen.method.fit(values.map(toLog));

  // Spread of errors (log scale), from the backtest and the fit itself
  const backtestLogErrors = chosen.points
    .filter((p) => p.predicted > 0 && p.actual > 0)
    .map((p) => Math.log(p.actual / p.predicted));
  const sigma = Math.max(
    std(fitted.residuals.slice(-12)),
    std(backtestLogErrors),
    0.03
  );

  const lastMonth = months[months.length - 1];
  const logAdj = Math.log(adjustment.factor);
  const forecast: ForecastPoint[] = [];
  for (let h = 1; h <= horizon; h++) {
    const center = fitted.forecast(h) + logAdj;
    const spread = Z_80 * sigma * Math.sqrt(h);
    forecast.push({
      month: addMonths(lastMonth, h),
      predicted: round(fromLog(center)),
      lower: round(fromLog(center - spread)),
      upper: round(fromLog(center + spread)),
    });
  }

  // Was each backtest month inside the 80% range that would have been given?
  const within = chosen.points.filter((p) => {
    const c = toLog(p.predicted);
    return (
      p.actual >= fromLog(c - Z_80 * sigma) && p.actual <= fromLog(c + Z_80 * sigma)
    );
  }).length;

  const mae = chosen.points.length
    ? chosen.points.reduce((a, p) => a + Math.abs(p.error_pct), 0) /
      chosen.points.length
    : null;

  return {
    method: {
      key: chosen.method.key,
      name: chosen.method.name,
      description: chosen.method.description,
    },
    forecast,
    backtest: chosen.points.map((p) => ({
      month: p.month,
      predicted: round(p.predicted),
      actual: round(p.actual),
      error_pct: round(p.error_pct, 1),
    })),
    accuracy: {
      mean_abs_error_pct: mae === null ? null : round(mae, 1),
      within_range_pct: chosen.points.length
        ? round((within / chosen.points.length) * 100)
        : null,
      rating: ratingFor(mae),
    },
    adjustment: {
      factor: round(adjustment.factor, 3),
      reason: adjustment.reason,
    },
    candidates: scored.map((s) => ({
      key: s.method.key,
      name: s.method.name,
      mean_abs_error_pct: s.score === null ? null : round(s.score, 1),
    })),
  };
};
