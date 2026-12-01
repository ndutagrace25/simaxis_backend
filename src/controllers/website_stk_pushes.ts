import httpStatus from "http-status";
import { Request, Response } from "express";
import websiteStkPushQueries from "../queries/website_stk_pushes";
import { parseDateRange, parsePeriod } from "../queries/activityReport";

const getWebsiteStkPushSummary = async (req: Request, res: Response) => {
  const page = Math.max(1, Number(req?.query?.page) || 1);
  const limit = Math.max(1, Number(req?.query?.limit) || 10);
  const exportAll = req?.query?.export_all === "true";

  try {
    const range =
      req.query.start_date || req.query.end_date
        ? parseDateRange(req.query.start_date, req.query.end_date)
        : undefined;

    const { rows: data, total } =
      await websiteStkPushQueries.getWebsiteStkPushSummary(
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
    console.error("Error fetching website STK push summary:", error);
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

const getWebsiteStkPushReport = async (req: Request, res: Response) => {
  try {
    const period = parsePeriod(req.query.period);
    const range = parseDateRange(req.query.start_date, req.query.end_date);
    const report = await websiteStkPushQueries.getWebsiteStkPushReport(
      period,
      range
    );
    return res.status(httpStatus.OK).json({ statusCode: httpStatus.OK, ...report });
  } catch (error: any) {
    console.error("Error fetching website STK push report:", error);
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

export = {
  getWebsiteStkPushSummary,
  getWebsiteStkPushReport,
};
