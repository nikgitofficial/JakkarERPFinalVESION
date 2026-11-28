import { NextFunction, Request, Response } from "express";
import morgan from "morgan";
import { isProd, isTest } from "../config/env";
import { logger } from "../lib/logger";

/** One JSON line per request in production; readable morgan output while developing; silent in tests. */
export const requestLog = isTest
  ? (_req: Request, _res: Response, next: NextFunction) => next()
  : isProd
    ? (req: Request, res: Response, next: NextFunction) => {
        const start = process.hrtime.bigint();
        res.on("finish", () => {
          if (req.path === "/api/health") return;
          logger.info("request", {
            method: req.method, path: req.originalUrl.split("?")[0], status: res.statusCode,
            ms: Math.round(Number(process.hrtime.bigint() - start) / 1e6), userId: req.user?.id,
          });
        });
        next();
      }
    : morgan("dev");
