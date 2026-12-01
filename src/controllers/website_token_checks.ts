import httpStatus from "http-status";
import websiteTokenChecksQueries from "../queries/website_token_checks";
import { Request, Response } from "express";
import { parseDateRange, parsePeriod } from "../queries/activityReport";

const getWebsiteTokenCheckSummary = async (req: Request, res: Response) => {
  const page = Math.max(1, Number(req?.query?.page) || 1);
  const limit = Math.max(1, Number(req?.query?.limit) || 10);
  const exportAll = req?.query?.export_all === "true";

  try {
    // Without dates the summary covers all time, as before.
    const range =
      req.query.start_date || req.query.end_date
        ? parseDateRange(req.query.start_date, req.query.end_date)
        : undefined;

    const { rows: data, total } =
      await websiteTokenChecksQueries.getWebsiteTokenCheckSummary(
        page,
        limit,
        exportAll,
        range
      );

    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      data,
      total,
      page: exportAll ? 1 : page,
      limit: exportAll ? total : limit,
    });
  } catch (error: any) {
    console.error("Error fetching website token check summary:", error);
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

const getWebsiteTokenCheckReport = async (req: Request, res: Response) => {
  try {
    const period = parsePeriod(req.query.period);
    const range = parseDateRange(req.query.start_date, req.query.end_date);
    const report = await websiteTokenChecksQueries.getWebsiteTokenCheckReport(
      period,
      range
    );
    return res.status(httpStatus.OK).json({ statusCode: httpStatus.OK, ...report });
  } catch (error: any) {
    console.error("Error fetching website token check report:", error);
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

export = {
  getWebsiteTokenCheckSummary,
  getWebsiteTokenCheckReport,
};
