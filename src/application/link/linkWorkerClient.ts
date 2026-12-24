// Builds one side of a pair (linkSide.ts) and compresses its feed in a Web Worker, so that publishing after a save never holds up typing.
// Without a worker the same function runs on the main thread (shaped like compareWorkerClient.ts).

import type { ScenarioRecords } from '../../domain/project';
import type { LinkSideRequest } from './linkSide';
import { packLinkSide, type PackedSide } from './packLinkSide';

export interface LinkWorkerRequest { id: number; records: ScenarioRecords; request: LinkSideRequest }
export type LinkWorkerResponse = { id: number; side: PackedSide } | { id: number; error: string };

/** The part of a Worker the client uses, so that a test can supply its own. */
export interface LinkWorkerLike {
  onmessage: ((event: MessageEvent<LinkWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(request: LinkWorkerRequest): void;
  terminate(): void;
}

export interface LinkEngine {
  build(records: ScenarioRecords, request: LinkSideRequest): Promise<PackedSide>;
  dispose(): void;
}

/** A new worker from linkWorker.ts, or undefined where the browser has no Worker. */
export function createBrowserLinkWorker(): LinkWorkerLike | undefined {
  if (typeof Worker === 'undefined') return undefined;
  return new Worker(new URL('./linkWorker.ts', import.meta.url), { type: 'module' });
}

/** The worker stopped or could not take the message; the request is run again on the main thread. */
class WorkerUnavailable extends Error {}

/** `createWorker` is called when a side is first built. When it returns nothing or throws, everything runs on the main thread. */
export function createLinkEngine(createWorker: () => LinkWorkerLike | undefined = createBrowserLinkWorker): LinkEngine {
  let worker: LinkWorkerLike | undefined;
  let attempted = false;
  let nextId = 1;
  const pending = new Map<number, { resolve(side: PackedSide): void; reject(error: Error): void }>();

  const failAll = (error: Error) => {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  const ensureWorker = (): LinkWorkerLike | undefined => {
    if (attempted) return worker;
    attempted = true;
    try { worker = createWorker(); } catch { worker = undefined; }
    if (!worker) return undefined;
    worker.onmessage = ({ data }) => {
      const request = pending.get(data.id);
      pending.delete(data.id);
      if ('error' in data) request?.reject(new Error(data.error));
      else request?.resolve(data.side);
    };
    worker.onerror = (event) => {
      failAll(new WorkerUnavailable(event.message || 'The link worker stopped unexpectedly.'));
      worker?.terminate();
      worker = undefined;
    };
    return worker;
  };

  return {
    async build(records, request) {
      const active = ensureWorker();
      if (active) {
        try {
          return await new Promise<PackedSide>((resolve, reject) => {
            const id = nextId;
            nextId += 1;
            pending.set(id, { resolve, reject });
            try {
              active.postMessage({ id, records, request });
            } catch (error) {
              pending.delete(id);
              reject(new WorkerUnavailable(error instanceof Error ? error.message : String(error)));
            }
          });
        } catch (error) {
          if (!(error instanceof WorkerUnavailable)) throw error;
        }
      }
      return packLinkSide(records, request);
    },
    dispose() {
      failAll(new Error('Publishing the pair was cancelled.'));
      worker?.terminate();
      worker = undefined;
      attempted = false;
    },
  };
}
