import express, { Router } from "express";
import website_stk_pushes from "../controllers/website_stk_pushes";
import verifyToken from "../utils/verifyToken";

const router: Router = express.Router();

router.get("/", verifyToken, website_stk_pushes.getWebsiteStkPushSummary);
router.get("/report", verifyToken, website_stk_pushes.getWebsiteStkPushReport);

export default router;
