import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { authClient } from "@/lib/supabase/server";

/** Handles the link in the sign-in email, for clients who click it instead of
 *  typing the code. Access is still checked on every page after this. */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const supabase = await authClient();
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const code = url.searchParams.get("code");
  let ok = false;
  if (tokenHash && type) ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  else if (code) ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  const dest = url.clone();
  dest.search = "";
  dest.pathname = ok ? "/" : "/login";
  return NextResponse.redirect(dest);
}
