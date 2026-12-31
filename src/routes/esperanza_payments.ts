import express, { Router } from "express";
import esperanza_payments from "../controllers/esperanza_payments";
import verifyToken from "../utils/verifyToken";
import { attachCurrentUser, requireDirector } from "../utils/currentUser";
import {
  saveEsperanzaPayment,
  voidEsperanzaPayment,
} from "../utils/esperanzaPaymentValidator";

const router: Router = express.Router();

// Everything here is for directors only.
router.use(verifyToken, attachCurrentUser, requireDirector);

router.get("/", esperanza_payments.getAllEsperanzaPayments);
router.get("/export", esperanza_payments.exportEsperanzaPayments);
router.get("/:id", esperanza_payments.getEsperanzaPayment);
router.post(
  "/",
  saveEsperanzaPayment,
  esperanza_payments.createEsperanzaPayment
);
router.put(
  "/:id",
  saveEsperanzaPayment,
  esperanza_payments.updateEsperanzaPayment
);
// Payments are voided with a reason, never deleted.
router.patch(
  "/:id/void",
  voidEsperanzaPayment,
  esperanza_payments.voidEsperanzaPayment
);

export default router;
