import express, { Router } from "express";
import partner_esperanza from "../controllers/partner_esperanza";
import { requirePartnerKey } from "../utils/partnerApiKey";
import { partnerApiLimiter } from "../utils/rateLimiter";

const router: Router = express.Router();

// Read-only endpoints called by Esperanza's own server (see
// docs/esperanza-partner-api.md). They use an API key, not a Simaxis login.
router.use(partnerApiLimiter, requirePartnerKey("ESPERANZA_API_KEY"));

router.get("/summary", partner_esperanza.getSummary);
router.get("/earnings", partner_esperanza.getEarnings);
router.get("/payments", partner_esperanza.getPayments);

export default router;
