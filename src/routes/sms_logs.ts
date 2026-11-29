import express, { Router } from "express";
import sms_logs from "../controllers/sms_logs";
import verifyToken from "../utils/verifyToken";
import { attachCurrentUser, requireStaff } from "../utils/currentUser";

const router: Router = express.Router();

// SMS logs contain tokens and customer phone numbers: admin staff only.
router.get("/", verifyToken, attachCurrentUser, requireStaff, sms_logs.getSmsLogs);
router.post(
  "/:id/retry",
  verifyToken,
  attachCurrentUser,
  requireStaff,
  sms_logs.retrySms
);

export default router;
