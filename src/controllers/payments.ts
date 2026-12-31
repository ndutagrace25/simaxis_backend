import httpStatus from "http-status";
import { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import customerMeterQueries from "../queries/customer_meters";
import paymentsQueries from "../queries/payments";
import esperanzaPaymentsQueries from "../queries/esperanza_payments";
import { roundMoney } from "../utils/money";
import { NAIROBI_TZ, nairobiYearMonth } from "../utils/nairobiTime";
import tokensQueries from "../queries/meter_tokens";
import { PaymentAttributes } from "../models/payments";
import axios from "axios";
import moment from "moment";
import meterQueries from "../queries/meter";
import { cleanPhone } from "../utils";
import { validationResult } from "express-validator";
import cron from "node-cron";
import logging from "npmlog";
import { sendTokenSms } from "../utils/tokenSms";
import websiteStkPushQueries from "../queries/website_stk_pushes";

const stron_config = require("../config/config").stron;
const sms_config = require("../config/config").sms;

// One-line JSON log for each step of a C2B (paybill) payment. Search Render
// logs for "[C2B]" or for a TransID to follow a single transaction.
const c2bLog = (
  step: string,
  transId: string | undefined,
  details: Record<string, unknown> = {}
) => {
  console.log(
    `[C2B] ${JSON.stringify({ step, trans_id: transId ?? null, ...details })}`
  );
};

// Safaricom sends transaction times as "YYYYMMDDHHmmss" in Kenya time
// (C2B TransTime, STK TransactionDate). Returns the time the customer paid,
// or the current time if the value is missing or malformed.
const mpesaTimeToDate = (value: unknown): Date => {
  const s = String(value ?? "").trim();
  if (/^\d{14}$/.test(s)) {
    const parsed = new Date(
      `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T` +
        `${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}+03:00`
    );
    if (!isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
};

// Last 4 digits only, so full tokens don't end up in logs.
const maskToken = (token: unknown) =>
  token ? `****${String(token).replace(/\s/g, "").slice(-4)}` : null;

interface RevenueDataPoint {
  period: string;
  revenue: number;
  date: string;
}

type FilterType = "daily" | "monthly" | "yearly";

interface RevenueResponse {
  data: RevenueDataPoint[];
  totalRevenue: number;
  periodLabel: string;
}

cron.schedule("0 */12 * * *", async () => {
  logging.info("Checking advanta balance", "");
  let balance: any = await axios.post(
    `${sms_config?.mainBaseUrl + `/getbalance/`}`,
    {
      apikey: sms_config?.apikey,
      partnerID: sms_config?.partnerID,
    }
  );

  let smsObject = {
    partnerID: sms_config?.partnerID,
    apikey: sms_config?.apikey,
    pass_type: "plain",
    clientsmsid: 1234,
    message: `Advanta SMS credit balance is currently at ${balance.data.credit}, consider topping up more credit to avoid SMS failures to SI-MAXIS customers`,
    shortcode: "SI-MAXIS",
  };
  if (balance.data.credit && parseInt(balance.data.credit) < 500) {
    logging.info("SMS is below threshold", balance.data.credit);
    await axios.post(`${sms_config?.mainBaseUrl + `/sendbulk`}`, {
      count: 1,
      smslist: [
        {
          ...smsObject,
          mobile: "+254708807403",
        },
        {
          ...smsObject,
          mobile: "+254721863405",
        },
        {
          ...smsObject,
          mobile: "+254722164408",
        },
      ],
    });
  } else {
    logging.info("SMS Balance", balance.data.credit);
  }
});

const paymentCallback = async (req: Request, res: Response) => {
  const { meter_number, meter_id } = req.query;
  const { Body } = req.body;

  console.log(Body, "getting here");

  // If this STK push came from the website's Buy Tokens form, record whether
  // the customer paid. Does nothing for dashboard STK pushes.
  const checkoutRequestId = Body?.stkCallback?.CheckoutRequestID;
  if (checkoutRequestId) {
    websiteStkPushQueries
      .recordCallbackResult(String(checkoutRequestId), {
        paid: Body?.stkCallback?.ResultCode === 0,
        mpesa_receipt: Body?.stkCallback?.CallbackMetadata?.Item?.find(
          (x: any) => x.Name === "MpesaReceiptNumber"
        )?.Value,
        result_desc: Body?.stkCallback?.ResultDesc,
      })
      .then((updated) => {
        if (updated) {
          console.log(
            `[STK] ${JSON.stringify({
              step: "public_buy_callback",
              checkout_request_id: checkoutRequestId,
              result_code: Body?.stkCallback?.ResultCode ?? null,
            })}`
          );
        }
      })
      .catch((error: any) =>
        console.log(
          `[STK] ${JSON.stringify({ step: "callback_record_error", message: error?.message })}`
        )
      );
  }

  let mpesaCode: any;

  // get customer meter by meter_id
  const customer_meter: any =
    await customerMeterQueries.getCustomerMeterByMeterId(
      // @ts-ignore
      meter_id
    );

  if (Body?.stkCallback?.ResultCode !== 0) {
    mpesaCode = { Value: "Request Cancelled" };

    let failedData: PaymentAttributes = {
      payment_code: mpesaCode?.Value,
      payment_date: new Date(),
      amount: 0,
      id: uuidv4(),
      payment_method: "MPESA",
      customer_id: customer_meter?.customer_id,
      // @ts-ignore
      meter_number,
      // @ts-ignore
      meter_id,
    };
    try {
      const paymentSaved = await paymentsQueries.create(failedData);
      return res.status(httpStatus.OK).json({
        statusCode: httpStatus.OK,
        paymentSaved,
      });
    } catch (error: any) {
      console.log(error.message);
      return res.status(httpStatus.BAD_REQUEST).json({
        statusCode: httpStatus.BAD_REQUEST,
        message: error.message,
      });
    }
  } else {
    mpesaCode = Body?.stkCallback?.CallbackMetadata?.Item.find(
      (x: any) => x.Name === "MpesaReceiptNumber"
    );
    let phone_number: any = Body?.stkCallback?.CallbackMetadata?.Item.find(
      (x: any) => x.Name === "PhoneNumber"
    );
    let amount: any = Body?.stkCallback?.CallbackMetadata?.Item.find(
      (x: any) => x.Name === "Amount"
    );

    console.log(meter_number, "meter_number");

    // payment details
    let data: PaymentAttributes = {
      phone_number: phone_number?.Value,
      payment_code: mpesaCode?.Value,
      amount: amount?.Value,
      payment_date: mpesaTimeToDate(
        Body?.stkCallback?.CallbackMetadata?.Item?.find(
          (x: any) => x.Name === "TransactionDate"
        )?.Value
      ),
      id: uuidv4(),
      payment_method: "MPESA",
      customer_id: customer_meter?.customer_id,
      // @ts-ignore
      meter_number,
      // @ts-ignore
      meter_id,
    };
    try {
      let paymentSaved: any;
      let stronToken: any;
      const paymentCodeExists = await paymentsQueries.getPaymentByMpesaCode(
        mpesaCode?.Value
      );
      // console.log(paymentCodeExists?.payment_code, "getting here 1");

      if (!paymentCodeExists?.payment_code) {
        console.log(paymentCodeExists?.payment_code, "getting here");
        try {
          paymentSaved = await paymentsQueries.create(data);
        } catch (error: any) {
          // A second copy of the same callback lost the race: the first
          // copy is already vending, so don't issue another token.
          if (paymentsQueries.isDuplicatePaymentCode(error)) {
            console.log(
              `[STK] ${JSON.stringify({ step: "duplicate_callback_skipped", payment_code: mpesaCode?.Value })}`
            );
            return res.status(httpStatus.OK).json({
              statusCode: httpStatus.OK,
              message: "Payment already recorded",
            });
          }
          throw error;
        }
        stronToken = await axios.post(`${stron_config.baseUrl}/VendingMeter`, {
          CompanyName: stron_config.CompanyName,
          UserName: stron_config.UserName,
          PassWord: stron_config.PassWord,
          MeterId: meter_number,
          is_vend_by_unit: "false",
          Amount: amount?.Value,
        });

        if (stronToken?.data?.length > 0) {
          let token = stronToken?.data[0];
          // save token
          let tokenData: any = {
            token: token?.Token,
            meter_id,
            issue_date: new Date(),
            amount: amount?.Value,
            token_type: "Energy Meter",
            total_units: token?.Total_unit,
            id: uuidv4(),
          };

          await tokensQueries.create(tokenData);

          // send sms
          await sendTokenSms({
            source: "stk_callback",
            route: "otp",
            mobile: `+${phone_number?.Value}`,
            // @ts-ignore
            meter_id,
            // @ts-ignore
            meter_number,
            payment_code: mpesaCode?.Value,
            token: token?.Token,
            message: `Mtr: ${meter_number}\nToken: ${
              token?.Token
            }\nDate: ${moment(new Date()).format("YYYYMMDD HH:mm")}\nUnits: ${
              token?.Total_unit
            }\nAmt: ${amount?.Value}`,
          });
        }
      }

      // [
      //   {
      //     Company_name: "SI-MAXIS",
      //     Username: "SimonMuiruri",
      //     Customer_id: "CTS-251966",
      //     Customer_name: "Grace Landlord",
      //     Customer_address: "Kikuyu",
      //     Customer_phone: "+254708807405",
      //     Meter_id: "12345678946",
      //     Meter_type: "Energy Meter",
      //     Total_paid: "100",
      //     Total_unit: "2.7",
      //     Unit: "kWh",
      //     Price: "35.00",
      //     Price_unit: "KES",
      //     Price_Categories: "Domestic",
      //     Rate: "5.600",
      //     Token: "2199 7924 1172 8374 6322",
      //     Gen_time: "2024.06.25",
      //   }
      // ];
      // send sms
      return res.status(httpStatus.OK).json({
        statusCode: httpStatus.OK,
        paymentSaved,
        stronToken,
      });
    } catch (error: any) {
      console.log(error.message, error.response, "2");
      return res.status(httpStatus.BAD_REQUEST).json({
        statusCode: httpStatus.BAD_REQUEST,
        message: error.message,
      });
    }
  }

  // {
  //   stkCallback: {
  //     MerchantRequestID: '1a9f-4ee1-b033-23e08eb44e5d12867554',
  //     CheckoutRequestID: 'ws_CO_24062024221042139708807403',    ResultCode: 0,
  //     ResultDesc: 'The service request is processed successfully.',
  //     CallbackMetadata: { Item: [
  //       { Name: 'Amount', Value: 1 },
  //       { Name: 'MpesaReceiptNumber', Value: 'SFO2JO4MPS' },
  //       { Name: 'Balance' },
  //       { Name: 'TransactionDate', Value: 20240624221426 },
  //       { Name: 'PhoneNumber', Value: 254708807403 }
  //     ] }
  //   }
  // }
};

const displayName = (user: any): string | null => {
  if (!user) return null;
  const customer = user.Customer;
  const fullName = [customer?.first_name, customer?.last_name]
    .filter(Boolean)
    .join(" ");
  return fullName || user.username || null;
};

// Flatten the reverser include into reversed_by_name.
const serializePayment = (payment: any) => {
  const { reverser, ...data } = payment.toJSON();
  return { ...data, reversed_by_name: displayName(reverser) };
};

const getAllPayments = async (req: Request, res: Response) => {
  const keyword: any = req?.query?.keyword ? req.query.keyword : "";
  const startDate: any = req?.query?.start_date ? req.query.start_date : "";
  const endDate: any = req?.query?.end_date ? req.query.end_date : "";
  const page = Math.max(1, Number(req?.query?.page) || 1);
  const limit = Math.max(1, Number(req?.query?.limit) || 10);
  const exportAll = req?.query?.export_all === "true";
  const status: any = req?.query?.status ? req.query.status : "";

  try {
    const { rows: payments, count: total } = await paymentsQueries.getAllPayments({
      searchTerm: keyword,
      page,
      limit,
      exportAll,
      startDate,
      endDate,
      status,
    });

    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      payments: payments.map(serializePayment),
      total,
      page: exportAll ? 1 : page,
      limit: exportAll ? total : limit,
    });
  } catch (error: any) {
    console.error("Error fetching payments:", error);
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

// Marks a payment as reversed so it no longer counts in revenue reports.
// Records the logged-in user and their reason.
const reversePayment = async (req: any, res: Response) => {
  const reason = String(req.body?.reason ?? "").trim();
  const userId = req.currentUser?.id;

  if (reason.length < 5) {
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: "Please give a reason for reversing this payment (at least 5 characters).",
    });
  }
  if (reason.length > 1000) {
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: "The reason can't be longer than 1000 characters.",
    });
  }
  if (!userId) {
    return res.status(httpStatus.FORBIDDEN).json({
      statusCode: httpStatus.FORBIDDEN,
      message: "We couldn't identify the logged-in user.",
    });
  }

  try {
    const result = await paymentsQueries.reversePayment(
      String(req.params.id),
      userId,
      reason
    );

    if (!result) {
      return res.status(httpStatus.NOT_FOUND).json({
        statusCode: httpStatus.NOT_FOUND,
        message: "Payment not found",
      });
    }
    if (result.alreadyReversed) {
      return res.status(httpStatus.CONFLICT).json({
        statusCode: httpStatus.CONFLICT,
        message: "This payment has already been reversed.",
      });
    }

    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      message: "Payment marked as reversed",
      payment: serializePayment(result.payment),
    });
  } catch (error: any) {
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

const mpesaConfirmation = async (req: Request, res: Response) => {
  console.log(req.body.MSISDN, "MSISDN CONFIRMATION");
  const transId = req.body?.TransID;
  c2bLog("confirmation_received", transId, {
    path: req.originalUrl,
    bill_ref: req.body?.BillRefNumber ?? null,
    amount: req.body?.TransAmount ?? null,
    trans_time: req.body?.TransTime ?? null,
    short_code: req.body?.BusinessShortCode ?? null,
    msisdn: req.body?.MSISDN ? `${String(req.body.MSISDN).slice(0, 12)}...` : null,
  });
  if (req.body.BillRefNumber) {
    // get meter by serial number
    const meter = await meterQueries.getMeterBySerialNumber(
      req.body.BillRefNumber
    );

    if (!meter) {
      c2bLog("rejected_meter_not_found", transId, {
        bill_ref: req.body.BillRefNumber,
      });
      return res.status(httpStatus.OK).json({
        ResultCode: "C2B00012", // invalid account number
        ResultDesc: "Rejected",
      });
    } else {
      let stage = "customer_meter_lookup";
      try {
        const customer_meter =
          await customerMeterQueries.getCustomerMeterByMeterId(
            // @ts-ignore
            meter?.dataValues?.id
          );

        console.log(customer_meter?.dataValues?.is_synced_to_stron);
        // check if the payment is already submited
        stage = "duplicate_check";
        const paymentCodeExists = await paymentsQueries.getPaymentByMpesaCode(
          req.body.TransID
        );

        c2bLog("meter_found", transId, {
          meter_id: meter?.dataValues?.id ?? null,
          meter_number: meter?.serial_number ?? null,
          customer_meter_found: !!customer_meter,
          customer_id: customer_meter?.customer_id ?? null,
          is_synced_to_stron: !!customer_meter?.dataValues?.is_synced_to_stron,
          already_recorded: !!paymentCodeExists?.payment_code,
        });

        if (
          !paymentCodeExists?.payment_code &&
          customer_meter?.dataValues?.is_synced_to_stron
        ) {
          let data: any = {
            phone_number: req.body.MSISDN,
            payment_code: req.body.TransID,
            amount: req.body.TransAmount,
            payment_date: mpesaTimeToDate(req.body.TransTime),
            id: uuidv4(),
            payment_method: "MPESA",
            customer_id: customer_meter?.customer_id,
            // @ts-ignore
            meter_number: req.body.BillRefNumber,
            // @ts-ignore
            meter_id: meter?.dataValues?.id,
          };

          // save payment
          stage = "save_payment";
          let savedPayment: any;
          try {
            savedPayment = await paymentsQueries.create(data);
          } catch (error: any) {
            // Same TransID delivered twice at once: the first copy vends.
            if (paymentsQueries.isDuplicatePaymentCode(error)) {
              c2bLog("skipped_duplicate", transId, { race: true });
              return res.status(httpStatus.OK).json({
                ResultCode: "C2B00016",
                ResultDesc: "Rejected",
              });
            }
            throw error;
          }
          c2bLog("payment_saved", transId, {
            payment_id: savedPayment?.id ?? data.id,
            amount: data.amount,
            meter_number: data.meter_number,
          });

          // send to stron
          stage = "stron_vend";
          const stronStarted = Date.now();
          c2bLog("stron_request", transId, {
            meter_number: meter?.serial_number ?? null,
            amount: req.body.TransAmount,
          });
          let stronToken = await axios.post(
            `http://www.server-newv.stronpower.com/api/VendingMeter`,
            {
              CompanyName: stron_config.CompanyName,
              UserName: stron_config.UserName,
              PassWord: stron_config.PassWord,
              MeterId: meter?.serial_number,
              is_vend_by_unit: "false",
              Amount: req.body.TransAmount,
            }
          );

          const stronFirst = Array.isArray(stronToken?.data)
            ? stronToken.data[0]
            : undefined;
          c2bLog("stron_response", transId, {
            http_status: stronToken?.status ?? null,
            duration_ms: Date.now() - stronStarted,
            is_array: Array.isArray(stronToken?.data),
            items: Array.isArray(stronToken?.data) ? stronToken.data.length : null,
            has_token: !!stronFirst?.Token,
            token: maskToken(stronFirst?.Token),
            total_unit: stronFirst?.Total_unit ?? null,
            // Raw body only when there is no token, to see Stron's error.
            ...(stronFirst?.Token
              ? {}
              : { body: JSON.stringify(stronToken?.data ?? null).slice(0, 500) }),
          });

          if (stronToken?.data?.length > 0) {
            let token = stronToken?.data[0];
            if (!token?.Token) {
              c2bLog("warning_stron_returned_no_token", transId, {
                body: JSON.stringify(token ?? null).slice(0, 500),
              });
            }
            // save token
            stage = "save_token";
            let tokenData: any = {
              token: token?.Token,
              meter_id: meter?.id,
              issue_date: new Date(),
              amount: req.body.TransAmount,
              token_type: "Energy Meter",
              total_units: token?.Total_unit,
              id: uuidv4(),
            };

            await tokensQueries.create(tokenData);
            c2bLog("token_saved", transId, {
              token_id: tokenData.id,
              token: maskToken(token?.Token),
              total_units: token?.Total_unit ?? null,
            });

            // send sms
            // Safaricom sends a hashed MSISDN here; sendTokenSms matches it
            // against known numbers for this meter, or lets Advanta resolve it.
            stage = "send_sms";
            const smsLog: any = await sendTokenSms({
              source: "c2b_confirmation",
              route: "otp",
              mobile: `${req.body.MSISDN}`,
              meter_id: meter?.id ? String(meter.id) : null,
              meter_number: String(meter?.serial_number ?? ""),
              payment_code: req.body.TransID,
              token: token?.Token,
              message: `Mtr: ${meter?.serial_number}\nToken: ${
                token?.Token
              }\nDate: ${moment(new Date()).format(
                "YYYY/MM/D HH:mm"
              )}\nUnits: ${token?.Total_unit}\nAmt: ${req.body.TransAmount}`,
            });
            c2bLog("sms_result", transId, {
              sms_log_id: smsLog?.id ?? null,
              logged: !!smsLog,
              is_hashed: smsLog?.is_hashed ?? null,
              phone_resolved: !!smsLog?.resolved_phone,
              status: smsLog?.status ?? null,
              response_code: smsLog?.response_code ?? null,
              last_error: smsLog?.last_error ?? null,
            });
            console.log("CONFIRMATION SUCCESSFUL");
            c2bLog("completed", transId);

            return res.status(httpStatus.OK).json({
              ResultCode: "0",
              ResultDesc: "Success",
            });
          } else {
            console.log("REJECT 1");
            c2bLog("rejected_stron_empty_response", transId, {
              note: "payment was saved but no token was issued",
            });
            return res.status(httpStatus.OK).json({
              ResultCode: "C2B00016",
              ResultDesc: "Rejected",
            });
          }
        } else {
          console.log("REJECT 2");
          c2bLog(
            paymentCodeExists?.payment_code
              ? "skipped_duplicate"
              : !customer_meter
              ? "rejected_no_customer_meter"
              : "rejected_not_synced_to_stron",
            transId
          );
          return res.status(httpStatus.OK).json({
            ResultCode: customer_meter?.dataValues?.is_synced_to_stron
              ? "C2B00016"
              : "C2B00012",
            ResultDesc: "Rejected",
          });
        }
      } catch (error: any) {
        console.log("REJECT 3", error.message);
        c2bLog("error", transId, {
          stage,
          message: error?.message ?? null,
          code: error?.code ?? null,
          http_status: error?.response?.status ?? null,
          response_body: error?.response?.data
            ? JSON.stringify(error.response.data).slice(0, 500)
            : null,
          payment_saved: !["customer_meter_lookup", "duplicate_check", "save_payment"].includes(stage),
        });
        return res.status(httpStatus.OK).json({
          ResultCode: "C2B00016",
          ResultDesc: "Rejected",
        });
      }
    }
  } else {
    console.log("CONFIRMATION OTHER ERRORS");
    c2bLog("rejected_missing_bill_ref", transId);

    return res.status(httpStatus.OK).json({
      ResultCode: "C2B00016", // other reasons
      ResultDesc: "Rejected",
    });
  }
};

const mpesaValidation = async (req: Request, res: Response) => {
  console.log(req.body.MSISDN, "MSISDN VALIDATION");

  console.log(req.body.BillRefNumber, "req.body.BillRefNumber");
  const transId = req.body?.TransID;
  c2bLog("validation_received", transId, {
    path: req.originalUrl,
    bill_ref: req.body?.BillRefNumber ?? null,
    amount: req.body?.TransAmount ?? null,
    trans_time: req.body?.TransTime ?? null,
  });

  if (req.body.BillRefNumber) {
    // get meter by serial number
    const meter = await meterQueries.getMeterBySerialNumber(
      req.body.BillRefNumber
    );

    if (!meter) {
      console.log("ACCOUNT METER NOT FOUND");
      c2bLog("validation_rejected_meter_not_found", transId, {
        bill_ref: req.body.BillRefNumber,
      });
      return res.status(httpStatus.OK).json({
        ResultCode: "C2B00012", // invalid account number
        ResultDesc: "Rejected",
      });
    } else {
      console.log("VALIDATION SUCCESSFUL");
      c2bLog(
        meter?.dataValues?.is_synced_to_stron
          ? "validation_accepted"
          : "validation_rejected_not_synced_to_stron",
        transId,
        { meter_id: meter?.dataValues?.id ?? null }
      );
      if (meter?.dataValues?.is_synced_to_stron) {
        return res.status(httpStatus.OK).json({
          ResultCode: "0",
          ResultDesc: "Accepted",
        });
      } else {
        return res.status(httpStatus.OK).json({
          ResultCode: "C2B00012", // invalid account number
          ResultDesc: "Rejected",
        });
      }
    }
  } else {
    console.log("VALIDATION OTHER EERORS");
    c2bLog("validation_rejected_missing_bill_ref", transId);
    return res.status(httpStatus.OK).json({
      ResultCode: "C2B00016", // other reasons
      ResultDesc: "Rejected",
    });
  }
};

const timeoutUrl = async (req: Request, res: Response) => {
  console.log("GETTING HERE");
  console.log(req.body);
  console.log(req.body?.Result?.ReferenceData);
  return res.status(httpStatus.OK).json({ message: "success" });
};

const manualPayment = async (req: Request, res: Response) => {
  const { meter_id, payment_code, phone_number, amount } = req.body;
  const errors: any = validationResult(req);

  if (!errors.isEmpty()) {
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: errors.errors[0]?.msg,
    });
  }

  let phone = cleanPhone(phone_number);

  // get customer meter information
  const customer_meter = await customerMeterQueries.getCustomerMeterByMeterId(
    meter_id
  );

  const meter = await meterQueries.getMeterById(meter_id);

  if (!customer_meter || !meter) {
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: `Meter number not found!`,
    });
  }

  try {
    let paymentSaved: any;
    let stronToken: any;

    let data: PaymentAttributes = {
      phone_number: phone,
      payment_code,
      amount: amount,
      payment_date: new Date(),
      id: uuidv4(),
      payment_method: "MPESA",
      customer_id: customer_meter?.customer_id,
      // @ts-ignore
      meter_number: meter?.serial_number,
      // @ts-ignore
      meter_id,
      // @ts-ignore
      generated_manually: true,
    };

    const paymentCodeExists = await paymentsQueries.getPaymentByMpesaCode(
      payment_code
    );

    if (!paymentCodeExists?.payment_code) {
      try {
        paymentSaved = await paymentsQueries.create(data);
      } catch (error: any) {
        if (paymentsQueries.isDuplicatePaymentCode(error)) {
          return res.status(httpStatus.BAD_REQUEST).json({
            statusCode: httpStatus.BAD_REQUEST,
            message: "Payment already exists",
          });
        }
        throw error;
      }

      stronToken = await axios.post(`${stron_config.baseUrl}/VendingMeter`, {
        CompanyName: stron_config.CompanyName,
        UserName: stron_config.UserName,
        PassWord: stron_config.PassWord,
        MeterId: meter?.serial_number,
        is_vend_by_unit: "false",
        Amount: amount,
      });

      if (stronToken?.data?.length > 0) {
        let token = stronToken?.data[0];
        // save token
        let tokenData: any = {
          token: token?.Token,
          meter_id,
          issue_date: new Date(),
          amount: amount,
          token_type: "Energy Meter",
          total_units: token?.Total_unit,
          id: uuidv4(),
          generated_manually: true,
        };

        await tokensQueries.create(tokenData);

        // send sms
        await sendTokenSms({
          source: "manual_payment",
          route: "otp",
          mobile: phone,
          meter_id: meter?.id ? String(meter.id) : null,
          meter_number: String(meter?.serial_number ?? ""),
          payment_code,
          token: token?.Token,
          message: `Mtr: ${meter?.serial_number}\nToken: ${
            token?.Token
          }\nDate: ${moment(new Date()).format("YYYY/MM/D HH:mm")}\nUnits: ${
            token?.Total_unit
          }\nAmt: ${amount}`,
        });
      }
      return res.status(httpStatus.OK).json({
        statusCode: httpStatus.OK,
        paymentSaved,
        message: "Payment saved and token generated successfully",
      });
    } else {
      return res.status(httpStatus.BAD_REQUEST).json({
        statusCode: httpStatus.BAD_REQUEST,
        message: "Payment already exists",
      });
    }
  } catch (error: any) {
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

const MPESA_API_URL =
  process.env.MPESA_API_URL || "https://mpesa-api-crjs.onrender.com";
const PUBLIC_BUY_MIN_AMOUNT = 10;
const PUBLIC_BUY_MAX_AMOUNT = 150000;

// Public (website) token purchase: the customer gives only their meter number,
// M-Pesa phone and amount. We look the meter up here so the website never
// needs internal IDs, refuse meters that can't be vended, then ask the
// mpesa_api service to send the STK push. Its callback lands on
// paymentCallback, which saves the payment, vends with Stron and SMSes the
// token exactly as for dashboard purchases.
const publicBuyToken = async (req: Request, res: Response) => {
  const meter_number = String(req.body?.meter_number ?? "").trim();
  const rawPhone = String(req.body?.phone ?? "").trim();
  const amount = Number(req.body?.amount);

  const reject = (status: number, message: string, reason: string) => {
    console.log(
      `[STK] ${JSON.stringify({ step: "public_buy_rejected", reason, meter_number })}`
    );
    return res.status(status).json({ statusCode: status, message });
  };

  if (!/^\d{11}$/.test(meter_number)) {
    return reject(
      httpStatus.BAD_REQUEST,
      "Meter number must be exactly 11 digits.",
      "invalid_meter_number"
    );
  }

  const phone = rawPhone ? cleanPhone(rawPhone) : "";
  if (!/^\+254[17]\d{8}$/.test(phone)) {
    return reject(
      httpStatus.BAD_REQUEST,
      "Enter a valid Safaricom number, e.g. 0712345678.",
      "invalid_phone"
    );
  }

  if (
    !Number.isInteger(amount) ||
    amount < PUBLIC_BUY_MIN_AMOUNT ||
    amount > PUBLIC_BUY_MAX_AMOUNT
  ) {
    return reject(
      httpStatus.BAD_REQUEST,
      `Amount must be a whole number between KES ${PUBLIC_BUY_MIN_AMOUNT} and KES ${PUBLIC_BUY_MAX_AMOUNT.toLocaleString()}.`,
      "invalid_amount"
    );
  }

  // From here the request is well-formed, so record it for the
  // "STK Push via Website" report. Tracking must never block a payment.
  const record = (
    status: "rejected" | "failed" | "sent",
    extra: { reason?: string; checkout_request_id?: string | null } = {}
  ) =>
    websiteStkPushQueries
      .create({ meter_number, phone, amount, status, ...extra })
      .catch((error: any) =>
        console.log(
          `[STK] ${JSON.stringify({ step: "record_error", message: error?.message })}`
        )
      );

  try {
    const meter: any = await meterQueries.getMeterBySerialNumber(
      // @ts-ignore serial numbers are stored as strings in practice
      meter_number
    );
    const customer_meter: any = meter
      ? await customerMeterQueries.getCustomerMeterByMeterId(meter.id)
      : null;

    if (!meter || !customer_meter) {
      record("rejected", { reason: "meter_not_found" });
      return reject(
        httpStatus.NOT_FOUND,
        "We couldn't find that meter number. Please check it and try again.",
        "meter_not_found"
      );
    }

    if (!customer_meter?.dataValues?.is_synced_to_stron) {
      record("rejected", { reason: "meter_not_synced" });
      return reject(
        httpStatus.UNPROCESSABLE_ENTITY,
        "This meter can't receive tokens online yet. Please contact us.",
        "meter_not_synced"
      );
    }

    const response = await axios.post(
      `${MPESA_API_URL}/pay`,
      {
        phone,
        amount,
        meter_number,
        meter_id: meter.id,
        customer_id: customer_meter.customer_id,
      },
      { timeout: 30000 }
    );

    console.log(
      `[STK] ${JSON.stringify({
        step: "public_buy_stk_sent",
        meter_number,
        amount,
        checkout_request_id: response.data?.CheckoutRequestID ?? null,
        response_code: response.data?.ResponseCode ?? null,
      })}`
    );

    // Awaited so the website gets an id to poll for the payment result.
    const sent: any = await record("sent", {
      checkout_request_id: response.data?.CheckoutRequestID ?? null,
    });

    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      request_id: sent?.id ?? null,
      message:
        response.data?.CustomerMessage ||
        "Check your phone and enter your M-Pesa PIN to complete the payment.",
    });
  } catch (error: any) {
    console.log(
      `[STK] ${JSON.stringify({
        step: "public_buy_error",
        meter_number,
        message: error?.message ?? null,
        http_status: error?.response?.status ?? null,
        response_body: error?.response?.data
          ? JSON.stringify(error.response.data).slice(0, 500)
          : null,
      })}`
    );
    record("failed", {
      reason: String(
        error?.response?.data?.errorMessage || error?.message || "unknown"
      ).slice(0, 255),
    });
    return res.status(httpStatus.BAD_GATEWAY).json({
      statusCode: httpStatus.BAD_GATEWAY,
      message:
        "We couldn't send the M-Pesa prompt right now. Please try again shortly, or pay via Paybill.",
    });
  }
};

// Website polls this after a Buy Tokens request until the customer pays or
// cancels. Status comes from the STK callback (see paymentCallback).
const publicBuyTokenStatus = async (req: Request, res: Response) => {
  const id = String(req.params?.id || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return res
      .status(httpStatus.NOT_FOUND)
      .json({ statusCode: httpStatus.NOT_FOUND, message: "Not found" });
  }
  try {
    const request: any = await websiteStkPushQueries.getById(id);
    if (!request) {
      return res
        .status(httpStatus.NOT_FOUND)
        .json({ statusCode: httpStatus.NOT_FOUND, message: "Not found" });
    }
    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      status: request.status, // sent | paid | not_paid | failed | rejected
      result_desc: request.result_desc ?? null,
      amount: request.amount,
      meter_number: request.meter_number,
    });
  } catch (error: any) {
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

const getRevenueData = async (req: Request, res: Response) => {
  const filterType: FilterType = req.query.filterType as FilterType;
  const selectedDate: string = req.query.selectedDate as string;

  const dateObj = new Date(selectedDate);
  let data: RevenueDataPoint[] = [];
  let periodLabel = "";

  try {
    switch (filterType) {
      case "daily":
        const { year, month } = nairobiYearMonth(dateObj);
        data = await paymentsQueries.getDailyRevenue(year, month);
        periodLabel = dateObj.toLocaleDateString("en-US", {
          year: "numeric",
          month: "long",
          timeZone: NAIROBI_TZ,
        });
        break;

      case "monthly":
        const selectedYear = nairobiYearMonth(dateObj).year;
        data = await paymentsQueries.getMonthlyRevenue(selectedYear);
        periodLabel = selectedYear.toString();
        break;

      case "yearly":
        data = await paymentsQueries.getYearlyRevenue(5);
        periodLabel = "Last 5 Years";
        break;

      default:
        throw new Error("Invalid filter type");
    }

    const totalRevenue = roundMoney(
      data.reduce((sum, item) => sum + item.revenue, 0)
    );
    // Esperanza figures are cumulative and not tied to the selected filter
    const [esperanzaTotalToDate, esperanzaPaidToDate] = await Promise.all([
      paymentsQueries.getEsperanzaTotalToDate(),
      esperanzaPaymentsQueries.getTotalPaid(),
    ]);

    return res.status(httpStatus.OK).json({
      data,
      totalRevenue,
      esperanzaPaidToDate,
      esperanzaBalanceToDate: roundMoney(
        esperanzaTotalToDate - esperanzaPaidToDate
      ),
      periodLabel,
    });
  } catch (error: any) {
    console.error("Error fetching revenue data:", error);
    return res.status(httpStatus.BAD_REQUEST).json({
      statusCode: httpStatus.BAD_REQUEST,
      message: error.message,
    });
  }
};

export = {
  getAllPayments,
  reversePayment,
  manualPayment,
  mpesaConfirmation,
  publicBuyToken,
  publicBuyTokenStatus,
  mpesaValidation,
  paymentCallback,
  timeoutUrl,
  getRevenueData,
};
