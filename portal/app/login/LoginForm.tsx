"use client";

import { useActionState } from "react";
import { sendCode, verifyCode, type LoginState } from "./actions";

export default function LoginForm({ denied }: { denied: boolean }) {
  const [emailState, emailAction, sending] = useActionState<LoginState, FormData>(sendCode, { step: "email" });
  const [codeState, codeAction, verifying] = useActionState<LoginState, FormData>(verifyCode, { step: "code" });
  const onCode = emailState.step === "code";

  if (!onCode) {
    return (
      <form action={emailAction} className="stack">
        {denied && <p className="notice">Your account doesn&apos;t have access. Contact us if you think this is a mistake.</p>}
        <label className="field">
          <span>Work email</span>
          <input name="email" type="email" autoComplete="email" required defaultValue={emailState.email} autoFocus />
        </label>
        {emailState.error && <p className="error">{emailState.error}</p>}
        <button className="btn primary" disabled={sending}>{sending ? "Sending…" : "Email me a sign-in code"}</button>
      </form>
    );
  }
  return (
    <form action={codeAction} className="stack">
      <p className="muted">{emailState.message}</p>
      <input type="hidden" name="email" value={emailState.email} />
      <label className="field">
        <span>Code</span>
        <input name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus pattern="[0-9 ]{6,12}" />
      </label>
      {codeState.error && <p className="error">{codeState.error}</p>}
      <button className="btn primary" disabled={verifying}>{verifying ? "Checking…" : "Sign in"}</button>
      <a className="muted small" href="/login">Use a different email</a>
    </form>
  );
}
