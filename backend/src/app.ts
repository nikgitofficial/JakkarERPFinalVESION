import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env";
import { pool } from "./db/pool";
import { errFields, logger } from "./lib/logger";
import { apiLimiter, writeLimiter } from "./middleware/rateLimit";
import { errorHandler, notFound } from "./middleware/error";
import { requestId } from "./middleware/requestId";
import { requestLog } from "./middleware/requestLog";
import { auditRouter } from "./routes/audit";
import { authRouter } from "./routes/auth";
import { accountingRouter } from "./routes/accounting";
import { calendarRouter } from "./routes/calendar";
import { collectionsRouter } from "./routes/collections";
import { contactsRouter } from "./routes/contacts";
import { creditNotesRouter } from "./routes/creditNotes";
import { holidaysRouter, attendanceRouter, leaveRouter } from "./routes/hrTime";
import { payrollRouter } from "./routes/hrPayroll";
import { timeLogEditRouter } from "./routes/timeLogEdit";
import { adminErrorsRouter } from "./routes/adminErrors";
import { specialPayRouter } from "./routes/specialPay";
import { payrollPostingRouter } from "./routes/payrollPosting";
import { essRouter } from "./routes/ess";
import { timeclockRouter } from "./routes/timeclock";
import { hrRouter } from "./routes/hr";
import { countsRouter } from "./routes/counts";
import { scrapRouter } from "./routes/scrap";
import { crewRouter } from "./routes/crew";
import { vanRouter } from "./routes/vanSales";
import { crmRouter } from "./routes/crm";
import { customersRouter } from "./routes/customers";
import { documentsRouter } from "./routes/documents";
import { deliveryRouter, invoicesRouter } from "./routes/delivery";
import { inventoryRouter } from "./routes/inventory";
import { locationsRouter } from "./routes/locations";
import { logisticsRouter } from "./routes/logistics";
import { productsRouter } from "./routes/products";
import { purchasingRouter } from "./routes/purchasing";
import { reconciliationRouter } from "./routes/reconciliation";
import { payablesRouter } from "./routes/payables";
import { reportsRouter } from "./routes/reports";
import { returnsRouter } from "./routes/returns";
import { salesRouter } from "./routes/sales";
import { setupRouter } from "./routes/setup";
import { stockReportsRouter } from "./routes/stockReports";
import { suppliersRouter } from "./routes/suppliers";
import { usersRouter } from "./routes/users";
import warehouse from "./routes/warehouse";

/** Builds the Express app without listening, so tests can drive it with a plain HTTP client. */
export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(requestId);
  app.use(helmet());
  // JSON compresses roughly 5-10x; photos (JPEG) are skipped by the default filter.
  app.use(compression({ threshold: 1024 }));
  // API answers hold payroll, people and money: never let a browser or proxy keep a copy.
  app.use("/api", (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
  // WEB_ORIGIN may list several addresses separated by commas, e.g. "http://localhost:3000,http://192.168.100.35:3000".
  app.use(cors({ origin: env.WEB_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean), credentials: true }));
  // The phone time clock sends photos, so it parses its own larger bodies before the general 100 KB parser.
  app.use("/api/timeclock", timeclockRouter);
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use(requestLog);

  // Health stays outside the rate limits so load balancers can poll it freely.
  app.get("/api/health", async (_req, res) => {
    try {
      await pool.query("select 1");
      res.json({ ok: true, service: "yuna-api" });
    } catch (e) {
      logger.error("health check failed", errFields(e));
      res.status(503).json({ ok: false, error: "Database unavailable" });
    }
  });

  app.use("/api", apiLimiter, writeLimiter);

  app.use("/api/auth", authRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/products", productsRouter);
  app.use("/api/locations", locationsRouter);
  app.use("/api/inventory", inventoryRouter);
  app.use("/api/suppliers", suppliersRouter);
  app.use("/api/purchasing", purchasingRouter);
  app.use("/api/customers", customersRouter);
  app.use("/api/sales", salesRouter);
  app.use("/api/crew", crewRouter);
  app.use("/api/van", vanRouter);
  app.use("/api/scrap", scrapRouter);
  app.use("/api/counts", countsRouter);
  app.use("/api/ess", essRouter);
  app.use("/api/hr/holidays", holidaysRouter);
  app.use("/api/hr/attendance", attendanceRouter);
  app.use("/api/hr/leave", leaveRouter);
  app.use("/api/hr/time-logs", timeLogEditRouter);
  app.use("/api/admin/errors", adminErrorsRouter);
  app.use("/api/hr/special-pay", specialPayRouter);
  app.use("/api/hr/payroll", payrollPostingRouter);
  app.use("/api/hr/payroll", payrollRouter);
  app.use("/api/hr", hrRouter);
  app.use("/api/logistics", logisticsRouter);
  app.use("/api/warehouse", warehouse);
  app.use("/api/delivery", deliveryRouter);
  app.use("/api/invoices", invoicesRouter);
  app.use("/api/collections", collectionsRouter);
  app.use("/api/returns", returnsRouter);
  app.use("/api/credit-notes", creditNotesRouter);
  app.use("/api/reconciliation", reconciliationRouter);
  app.use("/api/reports", reportsRouter);
  app.use("/api/setup", setupRouter);
  app.use("/api/documents", documentsRouter);
  app.use("/api/audit", auditRouter);
  app.use("/api/contacts", contactsRouter);
  app.use("/api/accounting", accountingRouter);
  app.use("/api/payables", payablesRouter);
  app.use("/api/calendar", calendarRouter);
  app.use("/api/crm", crmRouter);
  app.use("/api/stock", stockReportsRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
