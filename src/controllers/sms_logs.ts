import httpStatus from "http-status";
import { Request, Response } from "express";
import smsLogsQueries from "../queries/sms_logs";
import crypto from "crypto";
import logging from "npmlog";
import {
  applyDeliveryReport,
  retrySmsNow,
  SmsRetryError,
} from "../utils/tokenSms";

const readFilters = (req: Request) => ({
  status: req.query.status ? String(req.query.status) : undefined,
  delivery: req.query.delivery ? String(req.query.delivery) : undefined,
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

const tokensMatch = (given: string, expected: string) => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/**
 * Advanta delivery report callback (set in the Advanta portal as
 * https://<backend>/sms-logs/dlr-callback?token=<SMS_DLR_CALLBACK_TOKEN>).
 * Advanta doesn't sign callbacks, so the secret token in the URL is what
 * stops anyone else from writing delivery statuses.
 * Payload: {"description","messageid","timeTaken","timestamp"}
 */
const deliveryReportCallback = async (req: Request, res: Response) => {
  const expected = process.env.SMS_DLR_CALLBACK_TOKEN;
  const given = String(req.query.token || "");
  if (!expected || !given || !tokensMatch(given, expected)) {
    return res.sendStatus(httpStatus.NOT_FOUND);
  }

  const body = { ...(req.query || {}), ...(req.body || {}) } as any;
  const messageId = body.messageid ?? body.messageID ?? body["message-id"];
  const description = body.description ?? body["delivery-description"];

  try {
    if (messageId && description) {
      await applyDeliveryReport(String(messageId), {
        description: String(description),
        time: body.timestamp ?? body["delivery-time"] ?? null,
        tat: body.timeTaken ?? body["delivery-tat"] ?? null,
      });
    }
  } catch (error: any) {
    logging.error("DLR callback error", error?.message);
  }
  // Always acknowledge so Advanta doesn't keep resending.
  return res.status(httpStatus.OK).json({ received: true });
};

export = {
  getSmsLogs,
  retrySms,
  deliveryReportCallback,
};
