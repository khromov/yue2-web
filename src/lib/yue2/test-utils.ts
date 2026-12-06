// Helpers for the unit tests (Node only).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TOKENIZER } from './models';

// qwen.tiktoken (2.5 MB) is fetched once from Hugging Face into node_modules/.cache.
const CACHE = join(process.cwd(), 'node_modules/.cache/yue2/qwen.tiktoken');

export async function loadTiktoken(): Promise<string> {
	const local = process.env.QWEN_TIKTOKEN ?? CACHE;
	if (existsSync(local)) return readFileSync(local, 'utf8');
	const url = `https://huggingface.co/${TOKENIZER.repo}/resolve/${TOKENIZER.revision}/${TOKENIZER.path}`;
	const res = await fetch(url);
	if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
	const text = await res.text();
	mkdirSync(dirname(CACHE), { recursive: true });
	writeFileSync(CACHE, text);
	return text;
}
