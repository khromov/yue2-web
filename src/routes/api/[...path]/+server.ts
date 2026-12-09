// The cloud's API (src/lib/remote/protocol.ts): every request goes to the cloud backend through
// the tunnel, with who is asking (src/lib/server/relay.ts).
import { relay, visitor } from '../../../lib/server/cloud';
import type { RequestHandler } from './$types';

export const prerender = false;

const forward: RequestHandler = ({ request, getClientAddress }) =>
	relay().forward(request, visitor(request, getClientAddress));

export const GET = forward;
export const POST = forward;
export const DELETE = forward;
