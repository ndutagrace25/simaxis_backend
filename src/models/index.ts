import { Sequelize } from "sequelize";
import { UserFactory } from "./user";

import { CustomerFactory } from "./customer";
import dotenv from "dotenv";
import { MeterTypesFactory } from "./meter_types";
import { MeterFactory } from "./meters";
import { CustomerMeterFactory } from "./customer_meters";
import { MeterTokenFactory } from "./meter_tokens";
import { PaymentFactory } from "./payments";
import { TenantsFactory } from "./tenants";
import { WebsiteTokenCheckFactory } from "./website_token_checks";
import { EsperanzaPaymentFactory } from "./esperanza_payments";
import { SmsLogFactory } from "./sms_logs";
import { WebsiteStkPushFactory } from "./website_stk_pushes";
import { PriceCategoryFactory } from "./price_categories";
dotenv.config();

const env = process.env.NODE_ENV;

console.log(process.env.NODE_ENV, "my variables")

// @ts-ignore
const config = require("../config/config")[env];

const sequelize = new Sequelize(
  // @ts-ignore
  config.database,
  config.username,
  config.password,
  config
);

const User = UserFactory(sequelize);
const Customer = CustomerFactory(sequelize);
const CustomerMeter = CustomerMeterFactory(sequelize);
const MeterTypes = MeterTypesFactory(sequelize);
const Meter = MeterFactory(sequelize);
const MeterToken = MeterTokenFactory(sequelize);
const Payment = PaymentFactory(sequelize);
const Tenant = TenantsFactory(sequelize);
const WebsiteTokenCheck = WebsiteTokenCheckFactory(sequelize);
const EsperanzaPayment = EsperanzaPaymentFactory(sequelize);
const SmsLog = SmsLogFactory(sequelize);
const WebsiteStkPush = WebsiteStkPushFactory(sequelize);
const PriceCategory = PriceCategoryFactory(sequelize);

// Define associations
// CUSTOMERS AND USERS
User.hasOne(Customer, { foreignKey: "user_id" });
Customer.belongsTo(User, { foreignKey: "user_id" });
// METER TYPES AND METERS
MeterTypes.hasMany(Meter, { foreignKey: "meter_type_id" });
Meter.belongsTo(MeterTypes, { foreignKey: "meter_type_id" });
// TENANT AND CUSTOMERS/LANDLORD
Customer.hasMany(Tenant, { foreignKey: "landlord_id" });
Tenant.belongsTo(Customer, { foreignKey: "landlord_id" });
// CUSTOMER/LANDLORD METERS AND CUSTOMERS
Customer.hasMany(CustomerMeter, { foreignKey: "customer_id" });
CustomerMeter.belongsTo(Customer, {foreignKey: "customer_id"});
// CUSTOMER METERS AND METERS
Meter.hasOne(CustomerMeter, { foreignKey: "meter_id" });
CustomerMeter.belongsTo(Meter, {foreignKey: "meter_id"});
// CUSTOMER METERS AND TENANTS
Tenant.hasOne(CustomerMeter, { foreignKey: "tenant_id" });
CustomerMeter.belongsTo(Tenant, {foreignKey: "tenant_id"});
// METERS AND METER TOKENS
Meter.hasMany(MeterToken, {foreignKey: "meter_id"});
MeterToken.belongsTo(Meter, {foreignKey: "meter_id"})
// TENANTS AND USERS
User.hasOne(Tenant, { foreignKey: "user_id" });
Tenant.belongsTo(User, { foreignKey: "user_id" });
// ESPERANZA PAYMENTS AND USERS
EsperanzaPayment.belongsTo(User, { foreignKey: "created_by", as: "creator" });
EsperanzaPayment.belongsTo(User, { foreignKey: "updated_by", as: "updater" });
EsperanzaPayment.belongsTo(User, { foreignKey: "voided_by", as: "voider" });
// PAYMENTS AND THE USER WHO REVERSED THEM
Payment.belongsTo(User, { foreignKey: "reversed_by", as: "reverser" });

export {
  sequelize,
  Customer,
  CustomerMeter,
  EsperanzaPayment,
  Meter,
  MeterToken,
  MeterTypes,
  Payment,
  PriceCategory,
  SmsLog,
  Tenant,
  User,
  WebsiteStkPush,
  WebsiteTokenCheck,
};
