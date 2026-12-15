import { titleCase } from "@/lib/format";

export default function FirmTags({ gpType, stage, hidden }: { gpType: string | null; stage?: string | null; hidden?: boolean }) {
  return (
    <>
      {gpType && <span className={`tag ${gpType}`}>{gpType}</span>}
      {stage && <span className="tag">{titleCase(stage)}</span>}
      {hidden && <span className="tag hidden" title="Hidden from clients">Hidden</span>}
    </>
  );
}
