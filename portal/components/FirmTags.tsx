export default function FirmTags({ gpType, hidden }: { gpType: string | null; hidden?: boolean }) {
  return (
    <>
      {gpType && <span className={`tag ${gpType}`}>{gpType}</span>}
      {hidden && <span className="tag hidden" title="Hidden from clients">Hidden</span>}
    </>
  );
}
