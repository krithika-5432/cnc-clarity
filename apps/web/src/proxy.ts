import { NextResponse, type NextRequest } from "next/server";

// Next.js 16 request proxy (formerly middleware). It only redirects signed-out visitors to the login
// page; every authorisation decision is enforced server-side by the API.
const PROTECTED = ["/home", "/insights", "/diagnose", "/assistant", "/forecasting", "/history", "/manuals", "/settings", "/admin"];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (!PROTECTED.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next();
  const hasSession = request.cookies.has("cc_session") || request.cookies.has("cc_access");
  if (hasSession) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|images|fonts|favicon.ico).*)"],
};
