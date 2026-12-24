import type { ScenarioRecords } from '../../domain/project';
import { createCompressedCsvArchive } from '../csvDownload';
import { buildLinkSide, type LinkSideBuild, type LinkSideRequest } from './linkSide';

/** A built side with its feed zipped. */
export type PackedSide = Omit<LinkSideBuild, 'files'> & { feed: ArrayBuffer | null };

export async function packLinkSide(records: ScenarioRecords, request: LinkSideRequest): Promise<PackedSide> {
  const { files, ...rest } = buildLinkSide(records, request);
  if (!files.length) return { ...rest, feed: null };
  const zip = await createCompressedCsvArchive(files.map((file) => ({ filename: file.name, contents: file.text })));
  return { ...rest, feed: await zip.arrayBuffer() };
}
