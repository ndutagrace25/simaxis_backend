import { Op } from "sequelize";
import { Customer, EsperanzaPayment, User } from "../models";
import { roundMoney } from "../utils/money";
import { nairobiDateStart } from "../utils/nairobiTime";

const userInclude = (as: "creator" | "updater" | "voider") => ({
  model: User,
  as,
  attributes: ["id", "username"],
  include: [{ model: Customer, attributes: ["first_name", "last_name"] }],
});
const withUsers = [
  userInclude("creator"),
  userInclude("updater"),
  userInclude("voider"),
];

// Voided payments are kept for the record but never count as paid.
const NOT_VOIDED = { is_voided: false };

interface EsperanzaPaymentFilters {
  searchTerm?: string;
  page?: number;
  limit?: number;
  exportAll?: boolean;
  startDate?: string;
  endDate?: string;
}

const getAll = async ({
  searchTerm = "",
  page = 1,
  limit = 10,
  exportAll = false,
  startDate = "",
  endDate = "",
}: EsperanzaPaymentFilters = {}) => {
  const where: any = {};

  if (searchTerm) {
    where[Op.or] = [
      { reference: { [Op.iLike]: `%${searchTerm}%` } },
      { payment_mode: { [Op.iLike]: `%${searchTerm}%` } },
    ];
  }

  if (startDate || endDate) {
    const paymentDateFilter: Record<symbol, Date> = {};

    if (startDate) {
      paymentDateFilter[Op.gte] = nairobiDateStart(startDate);
    }

    if (endDate) {
      paymentDateFilter[Op.lt] = nairobiDateStart(endDate, 1);
    }

    where.payment_date = paymentDateFilter;
  }

  const offset = (page - 1) * limit;
  return EsperanzaPayment.findAndCountAll({
    where,
    include: withUsers,
    distinct: true,
    // id breaks ties, so pages never repeat or skip same-day payments
    order: [
      ["payment_date", "DESC"],
      ["id", "ASC"],
    ],
    ...(exportAll ? {} : { limit, offset }),
  });
};

// Sum of all payments made to Esperanza to date, leaving out voided ones
const getTotalPaid = async (): Promise<number> => {
  const total = await EsperanzaPayment.sum("amount", {
    where: NOT_VOIDED,
  });
  return roundMoney(total);
};

const getById = async (id: string) => {
  return EsperanzaPayment.findByPk(id, { include: withUsers });
};

const create = async (details: {
  payment_date: Date;
  amount: number;
  payment_mode: string;
  reference?: string;
  created_by?: string;
  updated_by?: string;
}) => {
  return EsperanzaPayment.create(details);
};

// Returns null if the payment doesn't exist, or the unchanged payment (with
// isVoided) if it was voided: voided payments can't be edited.
const update = async (
  id: string,
  details: {
    payment_date?: Date;
    amount?: number;
    payment_mode?: string;
    reference?: string;
    updated_by?: string;
  }
) => {
  // The is_voided condition is part of the update itself, so a payment voided
  // at the same moment can't be edited.
  const [updated] = await EsperanzaPayment.update(
    { ...details, updated_at: new Date() },
    { where: { id, ...NOT_VOIDED } }
  );
  const payment = await getById(id);
  if (!payment) return null;
  return { payment, isVoided: updated === 0 };
};

// Voids a payment. Returns null if it doesn't exist, or the unchanged payment
// (with alreadyVoided) if it was voided before.
const voidPayment = async (id: string, voidedBy: string, reason: string) => {
  const now = new Date();
  const [updated] = await EsperanzaPayment.update(
    {
      is_voided: true,
      voided_at: now,
      voided_by: voidedBy,
      void_reason: reason,
      updated_at: now,
      updated_by: voidedBy,
    },
    { where: { id, ...NOT_VOIDED } }
  );
  const payment = await getById(id);
  if (!payment) return null;
  return { payment, alreadyVoided: updated === 0 };
};

export = {
  getAll,
  getTotalPaid,
  getById,
  create,
  update,
  voidPayment,
};
