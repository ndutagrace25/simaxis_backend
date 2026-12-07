import httpStatus from "http-status";
import axios from "axios";
import { Request, Response } from "express";
import priceCategoryQueries from "../queries/price_categories";

const stron = require("../config/config").stron;

// Price categories live here and on Stron. Every change goes to Stron first
// and is saved here only if Stron accepts it, so the two lists stay the same.

const PRICE_UNIT = "KES";
const VAT_RATE = 0;
const MAX_ID_ATTEMPTS = 10;

type StronResult = "ok" | "id_taken" | "error";

// Stron answers with a plain text message. Its exact success text isn't
// documented, so anything that isn't a known failure counts as success.
const readStron = (data: unknown): { result: StronResult; message: string } => {
  const message = typeof data === "string" ? data : JSON.stringify(data ?? "");
  if (/already\s*exist/i.test(message)) return { result: "id_taken", message };
  if (
    message.trim().toLowerCase() === "false" ||
    /does not exist|not exist|fail|error|invalid|cannot|can't/i.test(message)
  ) {
    return { result: "error", message };
  }
  return { result: "ok", message };
};

const callStron = async (
  endpoint: "NewPrice" | "UpdatePrice" | "DeletePrice",
  category: { price_id: string; name: string; price: number; remark?: string | null }
) => {
  const response = await axios.post(
    `${stron.baseUrl}/${endpoint}`,
    {
      CompanyName: stron.CompanyName,
      UserName: stron.UserName,
      PassWord: stron.PassWord,
      PRICE_ID: category.price_id,
      Categories: category.name,
      PRICE: category.price,
      VAT_RATE: VAT_RATE,
      PRICE_UNIT: PRICE_UNIT,
      REMARK: category.remark || "Si-Maxis",
    },
    { timeout: 30000 }
  );
  const read = readStron(response.data);
  console.log(
    `[PRICE] ${JSON.stringify({
      endpoint,
      price_id: category.price_id,
      name: category.name,
      result: read.result,
      stron: read.message.slice(0, 200),
    })}`
  );
  return read;
};

// Next PC-NNNN not used here, starting after the highest one we have.
const nextPriceId = (taken: string[], skip = 0) => {
  const highest = taken.reduce((max, id) => {
    const n = Number(id.replace(/^PC-/, ""));
    return Number.isFinite(n) && n > max ? n : max;
  }, 0);
  return `PC-${String(highest + 1 + skip).padStart(4, "0")}`;
};

const parseInput = (body: any) => {
  const name = String(body?.name ?? "").trim();
  const price = Number(body?.price);
  const remark = body?.remark ? String(body.remark).trim().slice(0, 255) : null;
  if (!name || name.length > 50) {
    return { error: "Enter a category name (up to 50 characters)." };
  }
  if (!Number.isFinite(price) || price <= 0 || price > 10000) {
    return { error: "Enter a price per unit greater than 0." };
  }
  return { name, price: Math.round(price * 100) / 100, remark };
};

const bad = (res: Response, message: string, status: number = httpStatus.BAD_REQUEST) =>
  res.status(status).json({ statusCode: status, message });

const getPriceCategories = async (_req: Request, res: Response) => {
  try {
    const categories = await priceCategoryQueries.getAll();
    return res.status(httpStatus.OK).json({ statusCode: httpStatus.OK, categories });
  } catch (error: any) {
    return bad(res, error.message);
  }
};

const createPriceCategory = async (req: Request, res: Response) => {
  const input = parseInput(req.body);
  if ("error" in input) return bad(res, input.error as string);

  try {
    if (await priceCategoryQueries.getByName(input.name)) {
      return bad(res, `A category called "${input.name}" already exists.`);
    }

    const taken = await priceCategoryQueries.getGeneratedPriceIds();
    for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt++) {
      const price_id = nextPriceId(taken, attempt);
      const stronResult = await callStron("NewPrice", { price_id, ...input });

      if (stronResult.result === "id_taken") continue; // ID used on Stron, try the next
      if (stronResult.result === "error") {
        return bad(res, `Stron rejected the category: ${stronResult.message}`);
      }

      const category = await priceCategoryQueries.create({
        price_id,
        ...input,
        vat_rate: VAT_RATE,
        price_unit: PRICE_UNIT,
      });
      return res.status(httpStatus.OK).json({
        statusCode: httpStatus.OK,
        message: `Price category saved and added to Stron as ${price_id}`,
        category,
      });
    }
    return bad(res, "Couldn't find a free price ID on Stron. Please try again.");
  } catch (error: any) {
    return bad(res, `Couldn't reach Stron: ${error.message}`, httpStatus.BAD_GATEWAY);
  }
};

const updatePriceCategory = async (req: Request, res: Response) => {
  const input = parseInput(req.body);
  if ("error" in input) return bad(res, input.error as string);

  try {
    const category: any = await priceCategoryQueries.getById(req.params.id);
    if (!category) return bad(res, "Price category not found.", httpStatus.NOT_FOUND);
    if (!category.price_id) {
      return bad(
        res,
        "This category's Stron price ID isn't known yet. Link its Stron ID first."
      );
    }

    // Meters are linked to a category by name on Stron and here, so a
    // category in use can't be renamed.
    if (input.name !== category.name) {
      if (await priceCategoryQueries.getByName(input.name)) {
        return bad(res, `A category called "${input.name}" already exists.`);
      }
      const inUse = await priceCategoryQueries.countMetersUsing(category.name);
      if (inUse > 0) {
        return bad(
          res,
          `Can't rename: ${inUse} meter(s) use "${category.name}". You can still change its price.`
        );
      }
    }

    const stronResult = await callStron("UpdatePrice", {
      price_id: category.price_id,
      ...input,
    });
    if (stronResult.result !== "ok") {
      return bad(res, `Stron rejected the update: ${stronResult.message}`);
    }

    const updated = await priceCategoryQueries.update(category.id, {
      ...input,
      is_synced_to_stron: true,
    });
    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      message: "Price category updated here and on Stron",
      category: updated,
    });
  } catch (error: any) {
    return bad(res, `Couldn't reach Stron: ${error.message}`, httpStatus.BAD_GATEWAY);
  }
};

const deletePriceCategory = async (req: Request, res: Response) => {
  try {
    const category: any = await priceCategoryQueries.getById(req.params.id);
    if (!category) return bad(res, "Price category not found.", httpStatus.NOT_FOUND);
    if (!category.price_id) {
      return bad(
        res,
        "This category's Stron price ID isn't known yet. Link its Stron ID first."
      );
    }

    const inUse = await priceCategoryQueries.countMetersUsing(category.name);
    if (inUse > 0) {
      return bad(
        res,
        `Can't delete: ${inUse} meter(s) still use "${category.name}". Move them to another category first.`
      );
    }

    const stronResult = await callStron("DeletePrice", {
      price_id: category.price_id,
      name: category.name,
      price: category.price,
      remark: category.remark,
    });
    if (stronResult.result !== "ok") {
      return bad(res, `Stron rejected the delete: ${stronResult.message}`);
    }

    await priceCategoryQueries.remove(category.id);
    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      message: "Price category deleted here and on Stron",
    });
  } catch (error: any) {
    return bad(res, `Couldn't reach Stron: ${error.message}`, httpStatus.BAD_GATEWAY);
  }
};

// For categories that existed on Stron before this feature: record their
// Stron PRICE_ID (from the Stron portal) so they can be edited and deleted.
// Doesn't call Stron.
const linkStronPriceId = async (req: Request, res: Response) => {
  const price_id = String(req.body?.price_id ?? "").trim();
  if (!price_id || price_id.length > 50) return bad(res, "Enter the Stron price ID.");

  try {
    const category: any = await priceCategoryQueries.getById(req.params.id);
    if (!category) return bad(res, "Price category not found.", httpStatus.NOT_FOUND);
    if (category.price_id) return bad(res, "This category already has a Stron price ID.");
    const other: any = await priceCategoryQueries.getByPriceId(price_id);
    if (other) return bad(res, `"${price_id}" is already used by "${other.name}".`);

    const updated = await priceCategoryQueries.update(category.id, { price_id });
    return res.status(httpStatus.OK).json({
      statusCode: httpStatus.OK,
      message: "Stron price ID linked",
      category: updated,
    });
  } catch (error: any) {
    return bad(res, error.message);
  }
};

export = {
  getPriceCategories,
  createPriceCategory,
  updatePriceCategory,
  deletePriceCategory,
  linkStronPriceId,
};
