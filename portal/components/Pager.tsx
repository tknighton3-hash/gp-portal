import Link from "next/link";

export default function Pager({ page, total, pageSize, params }: { page: number; total: number; pageSize: number; params: Record<string, string | undefined> }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const href = (p: number) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => v && sp.set(k, v));
    sp.set("page", String(p));
    return `?${sp}`;
  };
  return (
    <div className="pager">
      {page > 1 && <Link className="btn small" href={href(page - 1)}>Previous</Link>}
      <span className="muted small">Page {page} of {pages}</span>
      {page < pages && <Link className="btn small" href={href(page + 1)}>Next</Link>}
    </div>
  );
}
