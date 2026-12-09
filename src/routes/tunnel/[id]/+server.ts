// The cloud backend's whole answer to one request (src/lib/remote/tunnel.ts).
import { relay } from '../../../lib/server/cloud';
import type { RequestHandler } from './$types';

export const prerender = false;

export const POST: RequestHandler = ({ request, params }) => relay().answer(request, params.id);
