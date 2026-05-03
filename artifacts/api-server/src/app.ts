import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// CORS: extension popups send chrome-extension:// origins, which are
// allowed here. The mass-submit API is additionally protected by a
// bearer token (MASS_SUBMIT_TOKEN) — see lib/security.ts. If the token
// is set, broad CORS is harmless; if it isn't, the operator was warned.
app.use(
  cors({
    origin: (origin, cb) => cb(null, true),
    credentials: false,
  }),
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

export default app;
