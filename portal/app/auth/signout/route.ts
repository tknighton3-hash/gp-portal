import { NextResponse, type NextRequest } from "next/server";
import { authClient } from "@/lib/supabase/server";
import { getViewer } from "@/lib/viewer";
import { audit } from "@/lib/audit";

export async function POST(request: NextRequest) {
  const viewer = await getViewer();
  if (viewer) await audit(viewer, "sign_out").catch(() => {});
  const supabase = await authClient();
  await supabase.auth.signOut();
  const dest = request.nextUrl.clone();
  dest.pathname = "/login";
  dest.search = "";
  return NextResponse.redirect(dest, 303);
}
