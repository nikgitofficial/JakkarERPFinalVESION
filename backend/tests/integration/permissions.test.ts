import { beforeAll, describe, expect, it } from "vitest";
import { api, as, makeUser, TestUser } from "../helpers/app";
import type { Role } from "../../src/middleware/auth";

const roles: Role[] = ["admin", "procurement", "warehouse", "sales", "logistics", "finance", "management"];

describe("permissions", () => {
  const users = {} as Record<Role, TestUser>;
  beforeAll(async () => { for (const r of roles) users[r] = await makeUser(r); });

  it("every new endpoint needs a signed-in user", async () => {
    for (const url of ["/api/returns", "/api/credit-notes", "/api/reconciliation/trips", "/api/reports/dashboard", "/api/audit"]) {
      expect((await api().get(url)).status, url).toBe(401);
    }
  });

  const reads: [string, Role[]][] = [
    ["/api/returns", ["admin", "warehouse", "logistics", "finance", "management", "sales"]],
    ["/api/credit-notes", ["admin", "finance", "management", "sales", "logistics"]],
    ["/api/reconciliation/trips", ["admin", "logistics", "finance", "warehouse", "management"]],
    ["/api/reports/dashboard", ["admin", "management", "finance"]],
    ["/api/audit", ["admin"]],
  ];
  for (const [url, allowed] of reads) {
    it(`GET ${url} is limited to ${allowed.join(", ")}`, async () => {
      for (const r of roles) {
        const res = await api().get(url).set(as(users[r]));
        expect(res.status === 200, `${r} on ${url} gave ${res.status}`).toBe(allowed.includes(r));
        if (!allowed.includes(r)) expect(res.status).toBe(403);
      }
    });
  }

  it("write endpoints are restricted to their owners", async () => {
    const fake = "00000000-0000-4000-8000-000000000000";
    const writes: [string, string, Role[]][] = [
      ["/api/returns/truck", "post", ["admin", "warehouse", "logistics"]],
      ["/api/returns/customer", "post", ["admin", "warehouse", "logistics"]],
      ["/api/returns/write-off", "post", ["admin", "warehouse", "management"]],
      ["/api/credit-notes", "post", ["admin", "finance"]],
      [`/api/credit-notes/${fake}/void`, "post", ["admin", "finance"]],
      [`/api/reconciliation/trips/${fake}/explanations`, "put", ["admin", "logistics", "warehouse", "finance"]],
      [`/api/reconciliation/trips/${fake}/cash`, "put", ["admin", "finance"]],
      [`/api/reconciliation/trips/${fake}/close`, "post", ["admin", "finance", "logistics"]],
    ];
    for (const [url, method, allowed] of writes) {
      for (const r of roles) {
        const res = await (api() as any)[method](url).set(as(users[r])).send({});
        // Allowed roles get past the role check and fail on the empty body (400) or the unknown id (404).
        expect(res.status === 403, `${method} ${url} as ${r} gave ${res.status}`).toBe(!allowed.includes(r));
      }
    }
  });
});
