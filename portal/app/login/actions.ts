"use server";

import { redirect } from "next/navigation";
import { authClient } from "@/lib/supabase/server";
import { db } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { audit } from "@/lib/audit";

export type LoginState = { step: "email" | "code"; email?: string; message?: string; error?: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function isAllowed(email: string): Promise<boolean> {
  if (env.adminEmails().includes(email)) return true;
  const { data } = await db()
    .from("client_users")
    .select("id, clients!inner(active)")
    .ilike("email", email)
    .eq("clients.active", true)
    .maybeSingle();
  return !!data;
}

/** Step 1: send a one-time code. There is no sign-up: codes go only to emails
 *  Trey has added. The reply is the same either way, so the page can't be used
 *  to find out who has access. */
export async function sendCode(_: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") || "").trim().toLowerCase();
  if (!EMAIL.test(email)) return { step: "email", error: "Enter a valid email address." };
  const generic: LoginState = {
    step: "code",
    email,
    message: "If this email has access, we've sent it a 6-digit code. It expires in one hour.",
  };
  if (!(await isAllowed(email))) {
    await audit({ kind: "anonymous", email }, "sign_in_denied", { detail: "email not on any active client" });
    return generic;
  }
  // Make sure the sign-in account exists (only ever for allowed emails).
  const created = await db().auth.admin.createUser({ email, email_confirm: true });
  if (created.error && !/already/i.test(created.error.message)) {
    console.error("createUser failed", created.error.message);
  }
  const supabase = await authClient();
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) {
    console.error("signInWithOtp failed", error.message);
    return { step: "email", email, error: "We couldn't send a code just now. Try again in a minute." };
  }
  return generic;
}

/** Step 2: check the code and start the session. */
export async function verifyCode(_: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") || "").trim().toLowerCase();
  const token = String(form.get("code") || "").replace(/\s/g, "");
  if (!/^\d{6,10}$/.test(token)) return { step: "code", email, error: "Enter the code from the email." };
  if (!(await isAllowed(email))) return { step: "code", email, error: "That code didn't work." };
  const supabase = await authClient();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) return { step: "code", email, error: "That code didn't work or has expired." };
  const { getViewer } = await import("@/lib/viewer");
  const viewer = await getViewer();
  await audit(viewer ?? { kind: "anonymous", email }, "sign_in");
  redirect("/");
}
