import { Router, type IRouter } from "express";
import healthRouter from "./health";
import massSubmitRouter from "./mass-submit";

const router: IRouter = Router();

router.use(healthRouter);
router.use(massSubmitRouter);

export default router;
