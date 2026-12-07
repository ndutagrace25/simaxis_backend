import { Model, DataTypes, Sequelize } from "sequelize";

interface PriceCategoryAttributes {
  id?: string;
  price_id?: string | null; // Stron PRICE_ID, e.g. PC-0001
  name: string; // Stron "Categories"
  price: number;
  vat_rate?: number;
  price_unit?: string;
  remark?: string | null;
  is_synced_to_stron?: boolean;
  created_at?: Date;
  updated_at?: Date;
}

export class PriceCategory
  extends Model<PriceCategoryAttributes>
  implements PriceCategoryAttributes
{
  public id!: string;
  public price_id?: string | null;
  public name!: string;
  public price!: number;
  public vat_rate!: number;
  public price_unit!: string;
  public remark?: string | null;
  public is_synced_to_stron!: boolean;
  public created_at?: Date;
  public updated_at?: Date;
}

export const PriceCategoryFactory = (sequelize: Sequelize) => {
  PriceCategory.init(
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
      },
      price_id: { type: DataTypes.STRING, allowNull: true, unique: true },
      name: { type: DataTypes.STRING, allowNull: false, unique: true },
      price: { type: DataTypes.FLOAT, allowNull: false },
      vat_rate: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
      price_unit: { type: DataTypes.STRING, allowNull: false, defaultValue: "KES" },
      remark: { type: DataTypes.STRING, allowNull: true },
      is_synced_to_stron: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
    },
    {
      sequelize,
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
      tableName: "price_categories",
    }
  );

  return PriceCategory;
};
