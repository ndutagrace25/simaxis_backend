import axios from "axios";
import crypto from "crypto";
import cron from "node-cron";
import logging from "npmlog";
import { Op, QueryTypes } from "sequelize";
import { sequelize } from "../models";
import { SmsLog, SmsRoute, SmsSource } from "../models/sms_logs";
import cleanPhone from "./cleanPhone";

const sms_config = require("../config/config").sms;

const SENDER_ID = "SI-MAXIS";
const REQUEST_TIMEOUT_MS = 20000;
// Wait before each retry, in minutes. Its length is the number of retries,
// so a message gets 1 + RETRY_DELAYS_MINUTES.length attempts over ~4 hours.
const RETRY_DELAYS_MINUTES = [1, 5, 15, 30, 60, 120];
const MAX_ATTEMPTS = 1 + RETRY_DELAYS_MINUTES.length;
// A row stuck in pending/sending this long (e.g. the server restarted
// mid-send) is picked up again by the retry job.
const STUCK_AFTER_MINUTES = 10;

// Advanta response codes that will fail the same way however often we retry
// (https://developers.advantasms.com/sms-api/codes.html). These are marked
// Failed straight away so staff see them; "Retry now" still works once fixed.
// Retryable: 1004 low credit, 1005/1007 system error, 4090 internal error,
// and network/timeouts.
const PERMANENT_ERROR_CODES = new Set([
  "1001", // Invalid sender id
  "1002", // Network not allowed
  "1003", // Invalid mobile number
  "1006", // Invalid credentials
  "1009", // Unsupported data type
  "1010", // Unsupported request type
  "1012", // Too many messages on SMS list
  "1104", // Too many comma separated contacts
  "4091", // No Partner ID is set
  "4092", // No API key provided
  "4093", // Details not found
]);

// Delivery report outcomes that won't change any more
// (https://developers.advantasms.com/sms-api/delivery-status.html).
// SentToNetwork and Scheduled can still move on, so we keep checking those.
export const FINAL_DELIVERY_STATUSES = [
  "DeliveredToTerminal",
  "SenderName Blacklisted",
  "AbsentSubscriber",
  "DeliveryImpossible",
  "Unknown",
];
// Stop asking Advanta for a delivery report after this long
// (AbsentSubscriber can take 18-24 hours to come back).
const DLR_POLL_WINDOW_HOURS = 48;

const SHA256_HEX = /^[a-f0-9]{64}$/i;

export const isHashedMsisdn = (mobile: string) =>
  SHA256_HEX.test(String(mobile || "").trim());

// Safaricom hashes the payer's number as SHA-256 of "2547XXXXXXXX".
const toMsisdn = (phone: string): string | null => {
  if (!phone) return null;
  const cleaned = cleanPhone(String(phone));
  const digits = cleaned.replace(/^\+/, "");
  return /^254\d{9}$/.test(digits) ? digits : null;
};

const sha256 = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");

/**
 * A SHA-256 hash can't be reversed, so the only way to learn the real number
 * is to hash the numbers we already know for this meter (tenant, landlord,
 * and anyone who has paid for it before with a visible number) and see which
 * one matches.
 */
export const resolveHashedPhone = async (
  hash: string,
  meter_id?: string | null
): Promise<string | null> => {
  if (!meter_id || !isHashedMsisdn(hash)) return null;

  const rows = await sequelize.query<{ phone: string }>(
    `SELECT t.phone AS phone
       FROM customer_meters cm JOIN tenants t ON t.id = cm.tenant_id
      WHERE cm.meter_id = :meter_id
     UNION
     SELECT u.phone FROM customer_meters cm
       JOIN tenants t ON t.id = cm.tenant_id JOIN users u ON u.id = t.user_id
      WHERE cm.meter_id = :meter_id
     UNION
     SELECT u.phone FROM customer_meters cm
       JOIN customers c ON c.id = cm.customer_id JOIN users u ON u.id = c.user_id
      WHERE cm.meter_id = :meter_id
     UNION
     SELECT p.phone_number FROM payments p
      WHERE p.meter_id = :meter_id AND length(p.phone_number) < 20`,
    { replacements: { meter_id }, type: QueryTypes.SELECT }
  );

  const target = hash.trim().toLowerCase();
  for (const { phone } of rows) {
    const msisdn = toMsisdn(phone);
    if (msisdn && sha256(msisdn) === target) return msisdn;
  }
  return null;
};

// Advanta replies HTTP 200 even when it rejects a message; the real outcome is
// in "response-code" (200 = accepted), either at the top level or per message
// under "responses". Some responses spell it "respose-code".
export const parseAdvantaResponse = (body: any) => {
  const item = Array.isArray(body?.responses) ? body.responses[0] : body;
  const rawCode =
    item?.["response-code"] ?? item?.["respose-code"] ?? item?.response_code;
  const code = rawCode !== undefined && rawCode !== null ? String(rawCode) : null;
  return {
    ok: code === "200",
    code,
    description:
      item?.["response-description"] ?? item?.response_description ?? null,
    messageId:
      item?.messageid !== undefined && item?.messageid !== null
        ? String(item.messageid)
        : null,
  };
};

const attemptSend = async (log: SmsLog): Promise<boolean> => {
  const attempts = log.attempts + 1;
  // Claim the row only if nobody else has touched it since we read it, so the
  // retry job and a manual "Retry now" can never send the same SMS twice.
  const [claimed] = await SmsLog.update(
    { status: "sending", attempts, last_attempt_at: new Date() },
    { where: { id: log.id, status: log.status, attempts: log.attempts } }
  );
  if (claimed === 0) return false;
  await log.reload();

  // Prefer the real number when we know it; otherwise let Advanta resolve the hash.
  const useHash = log.is_hashed && !log.resolved_phone;
  const mobile = log.resolved_phone || log.original_mobile;
  const url = log.route === "otp" ? sms_config?.baseUrlOtp : sms_config?.baseUrl;

  let outcome: {
    ok: boolean;
    code: string | null;
    description: string | null;
    messageId: string | null;
    error: string | null;
  };

  try {
    const response = await axios.post(
      `${url}`,
      {
        apikey: sms_config?.apikey,
        partnerID: sms_config?.partnerID,
        mobile,
        message: log.message,
        shortcode: SENDER_ID,
        ...(useHash ? { hashed: true } : {}),
      },
      { timeout: REQUEST_TIMEOUT_MS }
    );
    const parsed = parseAdvantaResponse(response.data);
    outcome = {
      ...parsed,
      error: parsed.ok ? null : JSON.stringify(response.data).slice(0, 2000),
    };
  } catch (error: any) {
    outcome = {
      ok: false,
      code: error?.response?.status ? `HTTP_${error.response.status}` : null,
      description: error?.code || null,
      messageId: null,
      error: String(
        error?.response?.data
          ? JSON.stringify(error.response.data)
          : error?.message
      ).slice(0, 2000),
    };
  }

  const permanent = !outcome.ok && PERMANENT_ERROR_CODES.has(String(outcome.code));
  const retryDelay = permanent ? undefined : RETRY_DELAYS_MINUTES[attempts - 1];
  await log.update({
    status: outcome.ok ? "sent" : "failed",
    response_code: outcome.code,
    response_description: outcome.description,
    message_id: outcome.messageId,
    last_error: outcome.error,
    next_retry_at:
      !outcome.ok && retryDelay !== undefined
        ? new Date(Date.now() + retryDelay * 60 * 1000)
        : null,
  });

  if (outcome.ok) {
    logging.info(
      "SMS sent",
      `${log.source} meter=${log.meter_number} log=${log.id} messageid=${outcome.messageId}`
    );
  } else {
    logging.warn(
      "SMS failed",
      `${log.source} meter=${log.meter_number} log=${log.id} attempt=${attempts}/${MAX_ATTEMPTS} code=${outcome.code} ${outcome.description || ""} ${outcome.error || ""}`
    );
  }
  return true;
};

interface TokenSmsInput {
  source: SmsSource;
  route: SmsRoute;
  mobile: string;
  meter_id?: string | null;
  meter_number?: string | null;
  payment_code?: string | null;
  token?: string | null;
  message: string;
}

/**
 * Logs and sends a token SMS. Never throws: a failed SMS must not undo or
 * reject a payment whose token has already been generated. Failures are
 * retried by the retry job.
 */
export const sendTokenSms = async (input: TokenSmsInput) => {
  try {
    const mobile = String(input.mobile || "").trim();
    const is_hashed = isHashedMsisdn(mobile);
    let resolved_phone: string | null = null;
    if (is_hashed) {
      try {
        resolved_phone = await resolveHashedPhone(mobile, input.meter_id);
      } catch (error: any) {
        logging.warn("Could not resolve hashed phone", error?.message);
      }
    }

    const log = await SmsLog.create({
      source: input.source,
      route: input.route,
      meter_id: input.meter_id || null,
      meter_number: input.meter_number || null,
      payment_code: input.payment_code || null,
      token: input.token || null,
      original_mobile: mobile,
      is_hashed,
      resolved_phone,
      message: input.message,
    });

    await attemptSend(log);
    return log;
  } catch (error: any) {
    logging.error("sendTokenSms error", error?.message);
    return null;
  }
};

export class SmsRetryError extends Error {}

/**
 * Staff-triggered resend of a failed SMS. Works even after automatic retries
 * have run out (e.g. after topping up Advanta credit).
 */
export const retrySmsNow = async (id: string) => {
  const log = await SmsLog.findByPk(id);
  if (!log) throw new SmsRetryError("SMS log not found");
  if (log.status === "sent")
    throw new SmsRetryError("This SMS was already accepted by Advanta");
  if (log.status !== "failed")
    throw new SmsRetryError("This SMS is still being sent, try again shortly");

  if (log.is_hashed && !log.resolved_phone) {
    try {
      const resolved = await resolveHashedPhone(
        log.original_mobile,
        log.meter_id
      );
      if (resolved) await log.update({ resolved_phone: resolved });
    } catch (error: any) {
      logging.warn("Could not resolve hashed phone", error?.message);
    }
  }

  const sent = await attemptSend(log);
  if (!sent)
    throw new SmsRetryError("This SMS is already being retried, refresh shortly");
  await log.reload();
  return log;
};

// Advanta sends times like "2025-09-12 10:16:10" in Kenyan time.
const parseAdvantaTime = (value: unknown): Date | null => {
  if (!value || typeof value !== "string") return null;
  const date = new Date(`${value.trim().replace(" ", "T")}+03:00`);
  return isNaN(date.getTime()) ? null : date;
};

/**
 * Records a delivery report against the SMS with this Advanta message ID.
 * Used by both the callback endpoint and the getdlr poller.
 */
export const applyDeliveryReport = async (
  messageId: string,
  report: {
    description: string;
    code?: string | number | null;
    time?: string | null;
    tat?: string | null;
  }
) => {
  if (!messageId || !report.description) return 0;
  const [updated] = await SmsLog.update(
    {
      delivery_status: String(report.description).trim(),
      delivery_code:
        report.code !== undefined && report.code !== null
          ? String(report.code)
          : null,
      delivered_at: parseAdvantaTime(report.time),
      delivery_tat: report.tat ? String(report.tat) : null,
      dlr_checked_at: new Date(),
    },
    { where: { message_id: String(messageId) } }
  );
  if (updated) {
    logging.info("SMS delivery report", `messageid=${messageId} ${report.description}`);
  }
  return updated;
};

// Minutes to wait before asking Advanta again, by how many times we've asked.
const dlrPollDelayMinutes = (checks: number) =>
  checks < 3 ? 5 : checks < 6 ? 30 : 180;

let dlrPollRunning = false;

/**
 * Asks Advanta (getdlr) for delivery reports of accepted messages that don't
 * have a final outcome yet. Works without the callback being configured, and
 * catches anything the callback missed.
 */
export const pollDeliveryReports = async () => {
  if (dlrPollRunning || !sms_config?.mainBaseUrl) return;
  dlrPollRunning = true;
  try {
    const windowStart = new Date(
      Date.now() - DLR_POLL_WINDOW_HOURS * 60 * 60 * 1000
    );
    const candidates = await SmsLog.findAll({
      where: {
        status: "sent",
        message_id: { [Op.ne]: null },
        created_at: { [Op.gte]: windowStart },
        [Op.or]: [
          { delivery_status: null },
          { delivery_status: { [Op.notIn]: FINAL_DELIVERY_STATUSES } },
        ],
      },
      order: [["created_at", "ASC"]],
      limit: 200,
    });

    const now = Date.now();
    const due = candidates
      .filter((log) => {
        const last = log.dlr_checked_at || log.last_attempt_at || log.created_at;
        const lastMs = last ? new Date(last).getTime() : 0;
        return now - lastMs >= dlrPollDelayMinutes(log.dlr_checks) * 60 * 1000;
      })
      .slice(0, 50);

    for (const log of due) {
      try {
        const response = await axios.post(
          `${sms_config.mainBaseUrl}/getdlr/`,
          {
            apikey: sms_config?.apikey,
            partnerID: sms_config?.partnerID,
            messageID: log.message_id,
          },
          { timeout: REQUEST_TIMEOUT_MS }
        );
        const body = response.data || {};
        const description = body["delivery-description"];
        if (String(body["response-code"]) === "200" && description) {
          await applyDeliveryReport(String(log.message_id), {
            description,
            code: body["delivery-status"],
            time: body["delivery-time"],
            tat: body["delivery-tat"],
          });
        }
        // "No dlr" yet: just note that we checked.
        await SmsLog.update(
          { dlr_checked_at: new Date(), dlr_checks: log.dlr_checks + 1 },
          { where: { id: log.id } }
        );
      } catch (error: any) {
        logging.warn("DLR poll failed", `log=${log.id} ${error?.message}`);
        await SmsLog.update(
          { dlr_checked_at: new Date(), dlr_checks: log.dlr_checks + 1 },
          { where: { id: log.id } }
        );
      }
    }
  } catch (error: any) {
    logging.error("DLR poll job error", error?.message);
  } finally {
    dlrPollRunning = false;
  }
};

/**
 * Adds the delivery-report columns if the migration hasn't been run yet, so a
 * deploy without `db:migrate` doesn't break every SMS query. Safe to repeat.
 */
export const ensureSmsLogDeliveryColumns = async () => {
  try {
    await sequelize.query(`
      ALTER TABLE sms_logs
        ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(255),
        ADD COLUMN IF NOT EXISTS delivery_code VARCHAR(255),
        ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS delivery_tat VARCHAR(255),
        ADD COLUMN IF NOT EXISTS dlr_checked_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS dlr_checks INTEGER NOT NULL DEFAULT 0
    `);
  } catch (error: any) {
    logging.error("Could not ensure sms_logs delivery columns", error?.message);
  }
};

let retryRunning = false;

export const retryFailedSms = async () => {
  if (retryRunning) return;
  retryRunning = true;
  try {
    const now = new Date();
    const stuckBefore = new Date(Date.now() - STUCK_AFTER_MINUTES * 60 * 1000);
    const due = await SmsLog.findAll({
      where: {
        attempts: { [Op.lt]: MAX_ATTEMPTS },
        [Op.or]: [
          { status: "failed", next_retry_at: { [Op.lte]: now } },
          {
            status: { [Op.in]: ["pending", "sending"] },
            updated_at: { [Op.lt]: stuckBefore },
          },
        ],
      },
      order: [["created_at", "ASC"]],
      limit: 50,
    });

    for (const log of due) {
      if (log.is_hashed && !log.resolved_phone) {
        try {
          const resolved = await resolveHashedPhone(
            log.original_mobile,
            log.meter_id
          );
          if (resolved) await log.update({ resolved_phone: resolved });
        } catch (error: any) {
          logging.warn("Could not resolve hashed phone", error?.message);
        }
      }
      await attemptSend(log);
    }
  } catch (error: any) {
    logging.error("SMS retry job error", error?.message);
  } finally {
    retryRunning = false;
  }
};

export const startSmsRetryJob = () => {
  cron.schedule("*/2 * * * *", retryFailedSms);
  cron.schedule("*/5 * * * *", pollDeliveryReports);
  logging.info("SMS jobs scheduled", "retries every 2 min, delivery reports every 5 min");
};
