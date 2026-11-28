import { NextResponse, type NextRequest } from "next/server";

// Cheap gate only: the API is the real authority and answers 401 for invalid sessions.
export function middleware(req: NextRequest) {
  if (!req.cookies.get("yuna_session")) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(req.nextUrl.pathname)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/purchasing/:path*", "/suppliers/:path*", "/dashboard/:path*", "/products/:path*", "/inventory/:path*", "/movements/:path*",
    "/sales/:path*", "/customers/:path*", "/pricing/:path*",
    "/routes/:path*", "/picklist/:path*", "/scrap/:path*", "/counts/:path*", "/hr/:path*", "/crew/:path*",
    "/deliveries/:path*", "/invoices/:path*",
    "/receivables/:path*", "/payments/:path*",
    "/credit-notes/:path*", "/returns/:path*", "/reconciliation/:path*", "/audit/:path*", "/users/:path*", "/setup/:path*", "/soon/:path*", "/roles/:path*", "/docs/:path*", "/reports/:path*", "/reorder-point/:path*",
    "/contacts/:path*", "/calendar/:path*", "/crm/:path*", "/stock-overview/:path*", "/run-scheduler/:path*", "/count-tags/:path*", "/locations/:path*", "/accounting/:path*", "/system-errors/:path*",
  ],
};
