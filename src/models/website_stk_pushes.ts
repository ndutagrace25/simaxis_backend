import { Model, DataTypes, Sequelize } from "sequelize";

export type WebsiteStkPushStatus =
  | "rejected"
  | "failed"
  | "sent"
  | "paid"
  | "not_paid";

interface WebsiteStkPushAttributes {
  id?: string;
  meter_number: string;
  phone?: string | null;
  amount: number;
  status: WebsiteStkPushStatus;
  reason?: string | null;
  checkout_request_id?: string | null;
  mpesa_receipt?: string | null;
  result_desc?: string | null;
  created_at?: Date;
  updated_at?: Date;
}

export class WebsiteStkPush
  extends Model<WebsiteStkPushAttributes>
  implements WebsiteStkPushAttributes
{
  public id!: string;
  public meter_number!: string;
  public phone?: string | null;
  public amount!: number;
  public status!: WebsiteStkPushStatus;
  public reason?: string | null;
  public checkout_request_id?: string | null;
  public mpesa_receipt?: string | null;
  public result_desc?: string | null;
  public created_at?: Date;
  public updated_at?: Date;
}

export const WebsiteStkPushFactory = (sequelize: Sequelize) => {
  WebsiteStkPush.init(
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
      },
      meter_number: { type: DataTypes.STRING, allowNull: false },
      phone: { type: DataTypes.STRING, allowNull: true },
      amount: { type: DataTypes.FLOAT, allowNull: false },
      status: { type: DataTypes.STRING, allowNull: false },
      reason: { type: DataTypes.STRING, allowNull: true },
      checkout_request_id: { type: DataTypes.STRING, allowNull: true },
      mpesa_receipt: { type: DataTypes.STRING, allowNull: true },
      result_desc: { type: DataTypes.STRING, allowNull: true },
    },
    {
      sequelize,
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      tableName: "website_stk_pushes",
    }
  );

  return WebsiteStkPush;
};
