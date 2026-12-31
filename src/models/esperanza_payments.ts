import { Model, DataTypes, Sequelize } from "sequelize";

export interface EsperanzaPaymentAttributes {
  id?: string;
  payment_date: Date;
  amount: number;
  payment_mode: string;
  reference?: string;
  created_at?: Date;
  created_by?: string;
  updated_at?: Date;
  updated_by?: string;
  is_voided?: boolean;
  voided_at?: Date | null;
  voided_by?: string | null;
  void_reason?: string | null;
}

export class EsperanzaPayment
  extends Model<EsperanzaPaymentAttributes>
  implements EsperanzaPaymentAttributes
{
  public id!: string;
  public payment_date!: Date;
  public amount!: number;
  public payment_mode!: string;
  public reference?: string;
  public created_at?: Date;
  public created_by?: string;
  public updated_at?: Date;
  public updated_by?: string;
  public is_voided?: boolean;
  public voided_at?: Date | null;
  public voided_by?: string | null;
  public void_reason?: string | null;
}

export const EsperanzaPaymentFactory = (sequelize: Sequelize) => {
  EsperanzaPayment.init(
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
      },
      payment_date: {
        type: DataTypes.DATE,
        allowNull: false,
      },
      amount: {
        type: DataTypes.FLOAT,
        allowNull: false,
      },
      payment_mode: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      reference: {
        type: DataTypes.STRING,
      },
      created_at: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
      },
      created_by: {
        type: DataTypes.UUID,
        references: {
          model: "users",
          key: "id",
        },
        onUpdate: "CASCADE",
        onDelete: "SET NULL",
      },
      updated_at: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
      },
      updated_by: {
        type: DataTypes.UUID,
        references: {
          model: "users",
          key: "id",
        },
        onUpdate: "CASCADE",
        onDelete: "SET NULL",
      },
      is_voided: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      voided_at: {
        type: DataTypes.DATE,
      },
      voided_by: {
        type: DataTypes.UUID,
        references: {
          model: "users",
          key: "id",
        },
        onUpdate: "CASCADE",
        onDelete: "SET NULL",
      },
      void_reason: {
        type: DataTypes.TEXT,
      },
    },
    {
      sequelize,
      timestamps: false,
      tableName: "esperanza_payments",
    }
  );

  return EsperanzaPayment;
};
