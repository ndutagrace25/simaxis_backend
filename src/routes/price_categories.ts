import express, { Router } from "express";
import price_categories from "../controllers/price_categories";
import verifyToken from "../utils/verifyToken";
import requireRole from "../utils/requireRole";

const router: Router = express.Router();

// Any logged-in user can read the list (used by the customer meter forms);
// only Super Admins can change prices, which also changes them on Stron.
const superAdmin = requireRole("Super Admin");

router.get("/", verifyToken, price_categories.getPriceCategories);
router.post("/", verifyToken, superAdmin, price_categories.createPriceCategory);
router.put("/:id", verifyToken, superAdmin, price_categories.updatePriceCategory);
router.delete("/:id", verifyToken, superAdmin, price_categories.deletePriceCategory);
router.patch("/:id/link", verifyToken, superAdmin, price_categories.linkStronPriceId);

export default router;
