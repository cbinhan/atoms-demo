import { NextResponse, type NextRequest } from "next/server";

import { AID_COOKIE, AID_MAX_AGE_SECONDS, isValidAid } from "@/lib/aid";

/**
 * Assigns the anonymous identity cookie on first visit (SPEC §4).
 */
export function proxy(request: NextRequest) {
  if (isValidAid(request.cookies.get(AID_COOKIE)?.value)) {
    return NextResponse.next();
  }

  const aid = crypto.randomUUID();

  // Also forward the new id upstream so getOwnerId() sees it on this request.
  request.cookies.set(AID_COOKIE, aid);
  const response = NextResponse.next({ request: { headers: request.headers } });

  response.cookies.set({
    name: AID_COOKIE,
    value: aid,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: AID_MAX_AGE_SECONDS,
    path: "/",
  });
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|vendor/|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|txt|xml|map|woff2?)$).*)",
  ],
};
