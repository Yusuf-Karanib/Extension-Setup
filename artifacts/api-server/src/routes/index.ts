import { Router, type IRouter } from "express";
import healthRouter from "./health";
import massSubmitRouter from "./mass-submit";
import processRouter from "./process";

const router: IRouter = Router();

router.use(healthRouter);
router.use(massSubmitRouter);
router.use(processRouter);

export default router;
