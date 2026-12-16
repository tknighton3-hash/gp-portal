import { redirect } from "next/navigation";
import { getViewer } from "@/lib/viewer";
import { env } from "@/lib/env";
import LoginForm from "./LoginForm";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const denied = sp.denied === "1";
  if (!denied && (await getViewer())) redirect("/");
  return (
    <main className="login">
      <div className="login-card">
        <div className="brand-mark">{env.portalName()}</div>
        <h1>Sign in</h1>
        <p className="muted">Private research portal. Access is by invitation only.</p>
        <LoginForm denied={denied} />
      </div>
    </main>
  );
}
