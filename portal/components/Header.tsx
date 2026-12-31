import Link from "next/link";
import { env } from "@/lib/env";
import { viewerLabel, type Viewer } from "@/lib/viewer";

export default function Header({ viewer }: { viewer: Viewer }) {
  const name = env.portalName();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="logo">{name}<span>.</span></Link>
        <nav className="nav">
          <Link href="/">Overview</Link>
          <Link href="/firms">GPs</Link>
          <Link href="/pipeline">Pipeline</Link>
          <Link href="/travel">TK Travel</Link>
          <Link href="/updates">Updates</Link>
          <Link href="/map">Map</Link>
          <Link href="/fund-is">Big Fund Is</Link>
          {viewer.kind === "admin" && <Link href="/admin" style={{ color: "var(--accent)" }}>Admin</Link>}
        </nav>
        <div className="spacer" />
        <div className="who">
          <span>{viewerLabel(viewer)} · {viewer.email}</span>
          <form action="/auth/signout" method="post"><button>Sign out</button></form>
        </div>
      </div>
    </header>
  );
}
