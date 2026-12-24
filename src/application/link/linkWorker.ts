// The Web Worker entry of a pair's sides (linkWorkerClient.ts). It runs the same function the main thread runs. Messages are plain data and
// cross the boundary by structured clone; the zipped feed is handed over without a copy.

import type { LinkWorkerRequest, LinkWorkerResponse } from './linkWorkerClient';
import { packLinkSide } from './packLinkSide';

const post = (message: LinkWorkerResponse, transfer: Transferable[] = []) => (self as unknown as { postMessage(message: LinkWorkerResponse, transfer: Transferable[]): void }).postMessage(message, transfer);

self.onmessage = (event: MessageEvent<LinkWorkerRequest>) => {
  const { id, records, request } = event.data;
  packLinkSide(records, request).then(
    (side) => post({ id, side }, side.feed ? [side.feed] : []),
    (error: unknown) => post({ id, error: error instanceof Error ? error.message : String(error) }),
  );
};
