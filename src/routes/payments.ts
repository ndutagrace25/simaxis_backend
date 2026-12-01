import express, { Router } from "express";
import payments from "../controllers/payments";
import verifyToken from "../utils/verifyToken";
import {
  publicStkPushLimiter,
  publicStkStatusLimiter,
} from "../utils/rateLimiter";
import { requireWebsiteProxy } from "../utils/websiteProxy";

const router: Router = express.Router();

router.get("/", verifyToken, payments.getAllPayments);

router.get("/revenue", verifyToken, payments.getRevenueData);

// Public: used by the website "Buy Tokens" form. No login; rate-limited per IP.
router.post(
  "/public/buy-token",
  requireWebsiteProxy,
  publicStkPushLimiter,
  payments.publicBuyToken
);
router.get(
  "/public/buy-token/:id",
  requireWebsiteProxy,
  publicStkStatusLimiter,
  payments.publicBuyTokenStatus
);

export default router;
