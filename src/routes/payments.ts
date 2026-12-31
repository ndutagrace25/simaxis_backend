import express, { Router } from "express";
import payments from "../controllers/payments";
import verifyToken from "../utils/verifyToken";
import { attachCurrentUser } from "../utils/currentUser";
import { requireRoleWithMessage } from "../utils/requireRole";
import {
  publicStkPushLimiter,
  publicStkStatusLimiter,
} from "../utils/rateLimiter";
import { requireWebsiteProxy } from "../utils/websiteProxy";

const router: Router = express.Router();

router.get("/", verifyToken, payments.getAllPayments);

// Total revenue and Esperanza's balance: Super Admins only
router.get(
  "/revenue",
  verifyToken,
  requireRoleWithMessage(
    ["Super Admin"],
    "You are not authorized to view revenue reports"
  ),
  payments.getRevenueData
);

// Mark a payment as reversed (Super Admins only).
router.patch(
  "/:id/reverse",
  verifyToken,
  requireRoleWithMessage(
    ["Super Admin"],
    "You are not authorized to reverse payments"
  ),
  attachCurrentUser,
  payments.reversePayment
);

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
