// The cloud backend's end of the tunnel (src/lib/remote/tunnel.ts): GET connects, POST sends the
// frames of its event streams (and its heartbeats).
import { relay } from '../../lib/server/cloud';
import type { RequestHandler } from './$types';

export const prerender = false;

export const GET: RequestHandler = ({ request }) => relay().connect(request);
export const POST: RequestHandler = ({ request }) => relay().frames(request);
