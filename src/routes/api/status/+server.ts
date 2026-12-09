// Whether the cloud backend is connected: server-sent events for the page's Cloud switch.
import { relay } from '../../../lib/server/cloud';
import type { RequestHandler } from './$types';

export const prerender = false;

export const GET: RequestHandler = ({ request }) => relay().status(request);
