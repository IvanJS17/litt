// Express router of the law-alerts module. N1 has no HTTP surface: the
// connection is a service the sweep (slice N3) calls, and the screen (N4)
// adds its endpoints here. The router is not mounted by app.ts until then.

import { Router } from "express";
import { routerErrorHandler } from "../../middleware/asyncRoute";

export const lawAlertsRouter = Router();
lawAlertsRouter.use(routerErrorHandler);
