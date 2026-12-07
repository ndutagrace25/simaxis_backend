import { Op } from "sequelize";
import { CustomerMeter, PriceCategory } from "../models";

const getAll = async () =>
  PriceCategory.findAll({ order: [["created_at", "ASC"], ["name", "ASC"]] });

const getById = async (id: string) => PriceCategory.findByPk(id);

const getByName = async (name: string) =>
  PriceCategory.findOne({ where: { name } });

const getByPriceId = async (price_id: string) =>
  PriceCategory.findOne({ where: { price_id } });

// All PC-NNNN ids in use, so new ones can skip them.
const getGeneratedPriceIds = async () => {
  const rows = await PriceCategory.findAll({
    where: { price_id: { [Op.like]: "PC-%" } },
    attributes: ["price_id"],
  });
  return rows.map((r) => String(r.get("price_id")));
};

const create = async (data: {
  price_id: string;
  name: string;
  price: number;
  vat_rate: number;
  price_unit: string;
  remark?: string | null;
}) => PriceCategory.create({ ...data, is_synced_to_stron: true });

const update = async (id: string, data: Record<string, unknown>) => {
  await PriceCategory.update(data, { where: { id } });
  return PriceCategory.findByPk(id);
};

const remove = async (id: string) => PriceCategory.destroy({ where: { id } });

// How many customer meters are on this category. Meters with no category
// are synced to Stron as "Domestic", so they count towards it.
const countMetersUsing = async (name: string): Promise<number> =>
  CustomerMeter.count({
    where: (name === "Domestic"
      ? { [Op.or]: [{ categories: name }, { categories: { [Op.is]: null } }] }
      : { categories: name }) as any,
  });

export = {
  getAll,
  getById,
  getByName,
  getByPriceId,
  getGeneratedPriceIds,
  create,
  update,
  remove,
  countMetersUsing,
};
