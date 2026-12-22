import express, { Router } from "express";
import predictions from "../controllers/predictions";
import verifyToken from "../utils/verifyToken";
import requireRole from "../utils/requireRole";

const router: Router = express.Router();

// Growth and revenue predictions: Super Admins only
router.get("/", verifyToken, requireRole("Super Admin"), predictions.getPredictions);

export default router;
