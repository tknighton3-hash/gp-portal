import "server-only";
import { drivePrefix, graphToken, DocumentSourceError } from "@/lib/docs/source";

export const GRAPH = "https://graph.microsoft.com/v1.0";
const SELECT = "id,name,parentReference,file,folder,deleted,root,size,fileSystemInfo,lastModifiedDateTime";

export type DriveItem = {
  id: string;
  name?: string;
  parentReference?: { id?: string; driveId?: string };
  file?: object;
  folder?: object;
  deleted?: object;
  root?: object;
  size?: number;
  fileSystemInfo?: { lastModifiedDateTime?: string };
  lastModifiedDateTime?: string;
};

export type DeltaPage = { value: DriveItem[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };

/** The change feed for the whole drive. Microsoft only supports it on the root
 *  in OneDrive for Business, so the sync filters to the two GP folders itself. */
export function firstDeltaUrl(): string {
  return `${GRAPH}/${drivePrefix()}/root/delta?$select=${SELECT}`;
}

export class DeltaResetError extends Error {
  constructor(public restartUrl: string | null) {
    super("Microsoft asked for a fresh full pass of the change feed");
  }
}

async function graphFetch(url: string, attempt = 0): Promise<Response> {
  if (!url.startsWith(`${GRAPH}/`)) throw new DocumentSourceError("Unexpected Microsoft Graph URL");
  const res = await fetch(url, { headers: { authorization: `Bearer ${await graphToken()}` }, cache: "no-store" });
  // Throttled or briefly unavailable: wait as asked, a few times.
  if ((res.status === 429 || res.status === 503 || res.status === 504) && attempt < 4) {
    const wait = Math.min(Number(res.headers.get("retry-after")) || 2 ** attempt * 2, 60);
    await new Promise((r) => setTimeout(r, wait * 1000));
    return graphFetch(url, attempt + 1);
  }
  return res;
}

export async function getDeltaPage(url: string): Promise<DeltaPage> {
  const res = await graphFetch(url);
  if (res.status === 410) throw new DeltaResetError(res.headers.get("location"));
  if (!res.ok) throw new Error(`OneDrive change feed returned ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as DeltaPage;
}

/** Every item inside a folder, depth first. Used when a folder is moved into a
 *  GP folder, because the change feed reports the folder but not its contents. */
export async function listTree(folderId: string, out: DriveItem[] = []): Promise<DriveItem[]> {
  let url: string | undefined =
    `${GRAPH}/${drivePrefix()}/items/${encodeURIComponent(folderId)}/children?$top=999&$select=${SELECT}`;
  while (url) {
    const res = await graphFetch(url);
    if (!res.ok) throw new Error(`OneDrive folder listing returned ${res.status}`);
    const page = (await res.json()) as { value: DriveItem[]; "@odata.nextLink"?: string };
    for (const item of page.value) {
      item.parentReference = { ...item.parentReference, id: folderId };
      out.push(item);
      if (item.folder) await listTree(item.id, out);
    }
    url = page["@odata.nextLink"];
  }
  return out;
}

export async function downloadItem(id: string): Promise<Uint8Array> {
  const res = await graphFetch(`${GRAPH}/${drivePrefix()}/items/${encodeURIComponent(id)}/content`);
  if (!res.ok) throw new Error(`OneDrive download returned ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
