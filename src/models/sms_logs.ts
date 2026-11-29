import { Model, DataTypes, Sequelize } from "sequelize";

export type SmsStatus = "pending" | "sending" | "sent" | "failed";
export type SmsRoute = "sms" | "otp";
export type SmsSource =
  | "stk_callback"
  | "c2b_confirmation"
  | "manual_payment"
  | "manual_resend";

export interface SmsLogAttributes {
  id?: string;
  source: SmsSource;
  meter_id?: string | null;
  meter_number?: string | null;
  payment_code?: string | null;
  token?: string | null;
  original_mobile: string;
  is_hashed: boolean;
  resolved_phone?: string | null;
  route: SmsRoute;
  message: string;
  status?: SmsStatus;
  attempts?: number;
  response_code?: string | null;
  response_description?: string | null;
  message_id?: string | null;
  last_error?: string | null;
  last_attempt_at?: Date | null;
  next_retry_at?: Date | null;
  delivery_status?: string | null;
  delivery_code?: string | null;
  delivered_at?: Date | null;
  delivery_tat?: string | null;
  dlr_checked_at?: Date | null;
  dlr_checks?: number;
  created_at?: Date;
  updated_at?: Date;
}

export class SmsLog
  extends Model<SmsLogAttributes>
  implements SmsLogAttributes
{
  public id!: string;
  public source!: SmsSource;
  public meter_id?: string | null;
  public meter_number?: string | null;
  public payment_code?: string | null;
  public token?: string | null;
  public original_mobile!: string;
  public is_hashed!: boolean;
  public resolved_phone?: string | null;
  public route!: SmsRoute;
  public message!: string;
  public status!: SmsStatus;
  public attempts!: number;
  public response_code?: string | null;
  public response_description?: string | null;
  public message_id?: string | null;
  public last_error?: string | null;
  public last_attempt_at?: Date | null;
  public next_retry_at?: Date | null;
  public delivery_status?: string | null;
  public delivery_code?: string | null;
  public delivered_at?: Date | null;
  public delivery_tat?: string | null;
  public dlr_checked_at?: Date | null;
  public dlr_checks!: number;
  public created_at?: Date;
  public updated_at?: Date;
}

export const SmsLogFactory = (sequelize: Sequelize) => {
  SmsLog.init(
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
      },
      source: { type: DataTypes.STRING, allowNull: false },
      meter_id: { type: DataTypes.UUID, allowNull: true },
      meter_number: { type: DataTypes.STRING, allowNull: true },
      payment_code: { type: DataTypes.STRING, allowNull: true },
      token: { type: DataTypes.STRING, allowNull: true },
      original_mobile: { type: DataTypes.STRING, allowNull: false },
      is_hashed: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      resolved_phone: { type: DataTypes.STRING, allowNull: true },
      route: { type: DataTypes.STRING, allowNull: false },
      message: { type: DataTypes.TEXT, allowNull: false },
      status: {
        type: DataTypes.STRING,
        allowNull: false,
        defaultValue: "pending",
      },
      attempts: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      response_code: { type: DataTypes.STRING, allowNull: true },
      response_description: { type: DataTypes.TEXT, allowNull: true },
      message_id: { type: DataTypes.STRING, allowNull: true },
      last_error: { type: DataTypes.TEXT, allowNull: true },
      last_attempt_at: { type: DataTypes.DATE, allowNull: true },
      next_retry_at: { type: DataTypes.DATE, allowNull: true },
      delivery_status: { type: DataTypes.STRING, allowNull: true },
      delivery_code: { type: DataTypes.STRING, allowNull: true },
      delivered_at: { type: DataTypes.DATE, allowNull: true },
      delivery_tat: { type: DataTypes.STRING, allowNull: true },
      dlr_checked_at: { type: DataTypes.DATE, allowNull: true },
      dlr_checks: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
    },
    {
      sequelize,
      tableName: "sms_logs",
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
    }
  );

  return SmsLog;
};
