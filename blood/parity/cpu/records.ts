// What the programs of both sides write, and how it is compared: case by case.

import { readFileSync } from 'node:fs';

/** Starts a case: its name, a line feed and its result follow. */
const MARK = 0x1e;

export type Records = Map<string, Buffer>;

export function parseRecords(files: string[]): Records {
	const out: Records = new Map();
	for (const file of files) {
		const data = readFileSync(file);
		for (let at = data.indexOf(MARK); at >= 0 && at < data.length;) {
			const next = data.indexOf(MARK, at + 1);
			const end = next < 0 ? data.length : next;
			const line = data.indexOf(0x0a, at);
			const name = data.toString('utf8', at + 1, line);
			if (out.has(name)) throw new Error(`${file} has case ${name} twice`);
			out.set(name, data.subarray(line + 1, end));
			at = end;
		}
	}
	return out;
}

/** A difference that is meant. Anything else that differs is a failure. */
export interface Accepted {
	/**
	 * The case's name, which must differ this way: or a rule for the cases that may, by what the
	 * reference says of them.
	 */
	of: string | ((reference: Buffer) => boolean);
	why: string;
	/** Whether the two results differ in the way that is meant, and in no other. */
	holds: (reference: string, candidate: string) => boolean;
}

export interface Difference {
	case: string;
	/** The first line that differs, and the one before it. */
	at: string[];
	note?: string;
}

export interface Comparison {
	cases: number;
	equal: number;
	accepted: Map<Accepted, number>;
	differences: Difference[];
}

const lossy = (data: Buffer) => data.toString('utf8');
const cut = (line: string | undefined) =>
	line === undefined ? '(nothing)' : line.length > 200 ? `${line.slice(0, 200)}...` : line;

function firstDifference(reference: string, candidate: string): string[] {
	const [want, got] = [reference.split('\n'), candidate.split('\n')];
	const i = want.findIndex((line, k) => line !== got[k]);
	if (i < 0 && want.length === got.length) return ['only in bytes that are not UTF-8'];
	const at = i < 0 ? want.length : i;
	return [
		...(at > 0 ? [`after      ${cut(want[at - 1])}`] : []),
		`reference  ${cut(want[at])}`,
		`candidate  ${cut(got[at])}`
	];
}

/** `inputs` holds the names of the cases that have one, by the number the programs call them. */
export function compareRecords(
	reference: Records,
	candidate: Records,
	accepted: Accepted[],
	inputs: { name?: string }[] = []
): Comparison {
	const result: Comparison = {
		cases: reference.size,
		equal: 0,
		accepted: new Map(),
		differences: []
	};
	const differ = (name: string, at: string[], note?: string) =>
		result.differences.push({ case: name, at, note });
	for (const [id, want] of reference) {
		const input = /^\d+$/.test(id) ? inputs[Number(id)] : undefined;
		const name = input?.name ? `${id} (${input.name})` : id;
		const got = candidate.get(id);
		const known = accepted.find((a) => a.of === (input?.name ?? id));
		if (!got) {
			differ(name, [], 'the candidate has no such case');
		} else if (want.equals(got)) {
			if (known) differ(name, [], `no longer differs. Take it off the list: "${known.why}"`);
			else result.equal++;
		} else {
			const rule = known ?? accepted.find((a) => typeof a.of === 'function' && a.of(want));
			if (rule?.holds(lossy(want), lossy(got))) {
				result.accepted.set(rule, (result.accepted.get(rule) ?? 0) + 1);
			} else {
				differ(
					name,
					firstDifference(lossy(want), lossy(got)),
					rule && 'not in the way that is accepted'
				);
			}
		}
	}
	for (const id of candidate.keys()) {
		if (!reference.has(id)) differ(id, [], 'the reference has no such case');
	}
	if (!reference.size) differ('', [], 'nothing was compared');
	return result;
}
