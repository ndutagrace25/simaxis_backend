import httpStatus from "http-status";
import { Request, Response } from "express";
import smsLogsQueries from "../queries/sms_logs";
import { retrySmsNow, SmsRetryError } from "../utils/tokenSms";

const readFilters = (req: Request) => ({
  status: req.query.status ? String(req.query.status) : undefined,
  search: req.query.search ? String(req.query.search).trim() : undefined,
  startDate: req.query.start_date ? String(req.query.start_date) : undefined,
  endDate: req.query.end_date ? String(req.query.end_date) : undefined,
});

const getSmsLogs = async (req: Request, res: Response) => {
  const page = Math.max(1, Number(req?.query?.page) || 1);
  const limit = Math.min(500, Math.max(1, Number(req?.query?.limit) || 20));
  const exportAll = req?.query?.export_all === "true";
  const filters = readFilters(req);

  try {
    const [{ rows, total }, summary] = await Promise.all([
      smsLogsQueries.getSmsLogs({ filters, page, limit, exportAll }),
      smsLogsQueries.getSmsLogSummary(filters),
    ]);

    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      data: rows,
      summary,
      total,
      page: exportAll ? 1 : page,
      limit: exportAll ? total : limit,
    });
  } catch (error: any) {
    console.error("Error fetching SMS logs:", error);
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

const retrySms = async (req: Request, res: Response) => {
  try {
    const log = await retrySmsNow(String(req.params.id));
    const sent = log.status === "sent";

    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      sent,
      data: log,
      message: sent
        ? "SMS accepted by Advanta"
        : `Advanta did not accept the SMS${
            log.response_description ? ` (${log.response_description})` : ""
          }`,
    });
  } catch (error: any) {
    if (error instanceof SmsRetryError) {
      return res.status(httpStatus.BAD_REQUEST).json({
        statusCode: httpStatus.BAD_REQUEST,
        message: error.message,
      });
    }
    console.error("Error retrying SMS:", error);
    return res.status(httpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: httpStatus.INTERNAL_SERVER_ERROR,
      message: error.message,
    });
  }
};

export = {
  getSmsLogs,
  retrySms,
};
