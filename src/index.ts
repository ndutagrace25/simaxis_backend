import express, { Application, NextFunction, Request, Response } from "express";
import logging from "npmlog";
import { sequelize } from "./models";
import {
  ensureSmsLogDeliveryColumns,
  startSmsRetryJob,
} from "./utils/tokenSms";
import dotenv from "dotenv";
// @ts-ignore
import cors from "cors";

dotenv.config();

const app: Application = express();
// Render sits in front of the app as a single proxy hop. Trusting it makes
// req.ip the visitor's real IP, so the per-IP rate limiters on public
// endpoints limit each visitor rather than everyone at once.
app.set("trust proxy", 1);
const PORT = process.env.SI_PORT || 5002;

const corsOptions = {
  origin: "*",
  credentials: true,
  optionSuccessStatus: 200,
};

// Set up CORS with specific origin
app.use(cors());

// Your existing routes and middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  res.header(
    "Access-Control-Allow-Headers",
    "Origin, X-Requested-With, Content-Type, Accept, Authorization"
  );
  res.header(
    "Access-Control-Allow-Methods",
    "POST, GET, OPTIONS, DELETE, PUT, PATCH"
  );
  next();
});

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

//routes
import {
  callback,
  counties,
  customer,
  customer_meters,
  esperanza_payments,
  landlord,
  meter,
  meter_tokens,
  meter_types,
  partner_esperanza,
  payments,
  predictions,
  price_categories,
  sms_logs,
  tenant,
  user,
  website_stk_pushes,
  website_token_checks,
} from "./routes";

app.use("/callback", callback);
app.use("/counties", counties);
app.use("/customer", customer);
app.use("/customer-meter", customer_meters);
app.use("/esperanza-payments", esperanza_payments);
app.use("/landlord", landlord);
app.use("/meter", meter);
app.use("/meter_types", meter_types);
app.use("/partner/esperanza/v1", partner_esperanza);
app.use("/payments", payments);
app.use("/predictions", predictions);
app.use("/price-categories", price_categories);
app.use("/sms-logs", sms_logs);
app.use("/tenant", tenant);
app.use("/tokens", meter_tokens);
app.use("/user", user);
app.use("/website-stk-pushes", website_stk_pushes);
app.use("/website-token-checks", website_token_checks);

sequelize
  .sync()
  .then(async () => {
    logging.info("DB connected successfully", "");
    await ensureSmsLogDeliveryColumns();
    startSmsRetryJob();
  })
  .catch((err) => {
    console.error("Unable to connect to the database:", err);
  });

app.listen(PORT, () => {
  logging.info("Server running on port " + PORT, "");
});
