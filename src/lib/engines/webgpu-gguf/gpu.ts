// Thin WebGPU runtime for the engine: device acquisition with the adapter's largest limits,
// buffer accounting (current and peak bytes), a pipeline cache keyed by WGSL source, and a
// recorder that batches dispatches into one command buffer per forward pass with all uniform
// parameters packed into a single buffer (pooled: reused once its submit completed), and one
// persistent map-read buffer for readbacks.

export interface GpuInfo {
	adapter: string;
	/** The adapter's vendor as the browser names it ("apple", "nvidia", "arm", ...), or "". */
	vendor: string;
	/** The GPU's family as the browser names it ("metal-3", "valhall", ...), or "". */
	architecture: string;
	features: string[];
	limits: Record<string, number>;
	f16: boolean;
	subgroups: boolean;
	subgroupMin: number;
	subgroupMax: number;
	/**
	 * The subgroup size of a 256-invocation kernel when its invocations are laid out in order
	 * (subgroup_invocation_id = local_invocation_index % size, one size throughout), else 0.
	 * Measured by the engine at init (fast mode's subgroup kernels rely on it).
	 */
	subgroupLinear: number;
}

const LIMIT_KEYS = [
	'maxBufferSize',
	'maxStorageBufferBindingSize',
	'maxComputeWorkgroupStorageSize',
	'maxComputeInvocationsPerWorkgroup',
	'maxComputeWorkgroupSizeX',
	'maxComputeWorkgroupSizeY',
	'maxComputeWorkgroupsPerDimension',
	'maxStorageBuffersPerShaderStage'
] as const;

export type Binding = GPUBuffer | { buffer: GPUBuffer; offset?: number; size?: number };

interface PendingDispatch {
	pipeline: GPUComputePipeline;
	buffers: Binding[];
	params: ArrayBuffer | null;
	wg: [number, number, number];
	label: string;
}

interface RecordedDispatch {
	code: string;
	buffers: Binding[];
	params: ArrayBuffer | null;
	wg: [number, number, number];
	label: string;
}

/**
 * A recorded dispatch list (Gpu.record), replayed by Gpu.replay with setPipeline / setBindGroup /
 * dispatchWorkgroups only: explicit-layout pipelines, bind groups made once, and one persistent
 * uniform buffer holding every dispatch's params at a dynamic offset.
 */
export interface Graph {
	cmds: {
		pipeline: GPUComputePipeline;
		bg: GPUBindGroup;
		offset: number | null;
		wg: [number, number, number];
	}[];
	uniforms: GPUBuffer | null;
	/** The index into cmds after each layer (Gpu.cut while recording): replayPaced's slices. */
	cuts: number[];
}

/** The bind-group layout entries of a kernel's group-0 bindings; its uniform at a dynamic offset. */
function layoutEntries(code: string): GPUBindGroupLayoutEntry[] {
	const out: GPUBindGroupLayoutEntry[] = [];
	const re =
		/@group\(0\)\s*@binding\((\d+)\)\s*var<(storage|uniform)(?:\s*,\s*(read_write|read))?>/g;
	for (const m of code.matchAll(re)) {
		const type: GPUBufferBindingType =
			m[2] === 'uniform' ? 'uniform' : m[3] === 'read_write' ? 'storage' : 'read-only-storage';
		out.push({
			binding: Number(m[1]),
			visibility: GPUShaderStage.COMPUTE,
			buffer: { type, hasDynamicOffset: type === 'uniform' }
		});
	}
	return out;
}

/**
 * A WebGPU error in words: an out-of-memory one is named (browsers describe the call that
 * failed, "Buffer allocation failed", not the cause).
 */
export function gpuErrorText(e: GPUError): string {
	const oom = typeof GPUOutOfMemoryError !== 'undefined' && e instanceof GPUOutOfMemoryError;
	if (!oom) return e.message;
	return e.message ? `the GPU is out of memory (${e.message})` : 'the GPU is out of memory';
}

export class Gpu {
	device!: GPUDevice;
	/** Set by destroy(): every later call fails instead of touching a destroyed device. */
	destroyed = false;
	info!: GpuInfo;
	private pipelines = new Map<string, GPUComputePipeline>();
	/** The explicit-layout (dynamic uniform offset) pipelines of recorded graphs. */
	private dynPipelines = new Map<
		string,
		{ pipeline: GPUComputePipeline; layout: GPUBindGroupLayout }
	>();
	/** While record() runs: the dispatches it captures (nothing is queued). */
	private rec: RecordedDispatch[] | null = null;
	/** Bind-group layout of each pipeline, fetched once (getBindGroupLayout makes a new object). */
	private layouts = new WeakMap<GPUComputePipeline, GPUBindGroupLayout>();
	private live = new Map<GPUBuffer, number>();
	/** Creation serial of each live buffer (see mark / freeSince). */
	private serial = new Map<GPUBuffer, number>();
	private nextSerial = 0;
	bytes = 0;
	peak = 0;
	private pending: PendingDispatch[] = [];
	private encoder: GPUCommandEncoder | null = null;
	lost: string | null = null;
	/** First uncaptured WebGPU error (validation, out of memory); thrown at the next sync/read. */
	error: string | null = null;
	/** Per-label GPU time in ms when profiling is on (timestamp queries). */
	profile: Map<string, number> | null = null;
	private querySet: GPUQuerySet | null = null;

	async init(): Promise<GpuInfo> {
		if (typeof navigator === 'undefined' || !navigator.gpu)
			throw new Error('WebGPU is not available in this browser (navigator.gpu is missing).');
		const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
		if (!adapter) throw new Error('No WebGPU adapter is available (GPU blocklisted or disabled?).');
		const want: GPUFeatureName[] = [];
		const has = (f: string) => adapter.features.has(f);
		if (has('shader-f16')) want.push('shader-f16');
		if (has('subgroups')) want.push('subgroups');
		if (has('timestamp-query')) want.push('timestamp-query');
		const requiredLimits: Record<string, number> = {};
		for (const k of LIMIT_KEYS)
			requiredLimits[k] = (adapter.limits as unknown as Record<string, number>)[k];
		this.device = await adapter.requestDevice({ requiredFeatures: want, requiredLimits });
		void this.device.lost.then((i) => {
			this.lost = i.message || i.reason || 'device lost';
		});
		this.device.addEventListener('uncapturederror', (e) => {
			const msg = gpuErrorText(e.error);
			console.error(`WebGPU error: ${msg}`);
			this.error ??= msg;
		});
		const limits: Record<string, number> = {};
		for (const k of LIMIT_KEYS)
			limits[k] = (this.device.limits as unknown as Record<string, number>)[k];
		const ai = adapter.info as GPUAdapterInfo & {
			subgroupMinSize?: number;
			subgroupMaxSize?: number;
		};
		this.info = {
			adapter:
				[ai?.vendor, ai?.architecture, ai?.description].filter(Boolean).join(' / ') || 'unknown',
			vendor: (ai?.vendor ?? '').toLowerCase(),
			architecture: (ai?.architecture ?? '').toLowerCase(),
			features: [...this.device.features],
			limits,
			f16: this.device.features.has('shader-f16'),
			subgroups: this.device.features.has('subgroups'),
			subgroupMin: ai?.subgroupMinSize ?? 0,
			subgroupMax: ai?.subgroupMaxSize ?? 0,
			subgroupLinear: 0
		};
		return this.info;
	}

	/** Lower the binding limit used for splitting weights (tests of the split path). */
	bindingLimit: number | null = null;

	/** Workgroup (shared) memory the device allows a kernel. */
	get wgMem(): number {
		return this.info.limits.maxComputeWorkgroupStorageSize;
	}

	get maxBinding(): number {
		const m = Math.min(
			this.info.limits.maxStorageBufferBindingSize,
			this.info.limits.maxBufferSize
		);
		return this.bindingLimit ? Math.min(m, this.bindingLimit) : m;
	}

	buffer(size: number, label: string, usage = 0): GPUBuffer {
		this.alive();
		const sz = Math.max(16, Math.ceil(size / 16) * 16);
		if (sz > this.info.limits.maxBufferSize)
			throw new Error(`Buffer ${label} of ${sz} bytes exceeds maxBufferSize`);
		const b = this.device.createBuffer({
			size: sz,
			label,
			usage: usage || GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
		});
		this.live.set(b, sz);
		this.serial.set(b, this.nextSerial++);
		this.bytes += sz;
		if (this.bytes > this.peak) this.peak = this.bytes;
		return b;
	}

	/**
	 * Release a buffer. Submitted work that reads it keeps it alive until it completes; work
	 * queued but not submitted yet would not (a destroyed buffer fails the whole submit), so
	 * while any is queued the buffer is destroyed at the next submit (or discard).
	 */
	free(b: GPUBuffer | null | undefined) {
		if (!b) return;
		const sz = this.live.get(b);
		if (sz !== undefined) {
			this.bytes -= sz;
			this.live.delete(b);
			this.serial.delete(b);
		}
		if (this.destroyed) return;
		if (this.pending.length || this.encoder) this.transient.push(b);
		else b.destroy();
	}

	/** Work is queued and not submitted yet, or being recorded: either may bind any buffer. */
	get queued(): boolean {
		return this.pending.length > 0 || this.encoder !== null || this.rec !== null;
	}

	/** A point in the allocation order: freeSince(mark) releases what was created after it. */
	mark(): number {
		return this.nextSerial;
	}

	freeSince(mark: number) {
		for (const [b, n] of [...this.serial]) if (n >= mark) this.free(b);
	}

	/**
	 * Run allocations inside validation and out-of-memory error scopes: a buffer the device could
	 * not create fails here (and the caller can roll back) instead of at some later submit.
	 */
	async scoped<T>(what: string, fn: () => T): Promise<T> {
		this.device.pushErrorScope('out-of-memory');
		this.device.pushErrorScope('validation');
		let r: T | undefined;
		let failed: Error | null = null;
		try {
			r = fn();
		} catch (e) {
			failed = e instanceof Error ? e : new Error(`${what}: ${String(e)}`);
		}
		const v = await this.device.popErrorScope();
		const o = await this.device.popErrorScope();
		if (failed) throw failed;
		const e = o ?? v;
		if (e) throw new Error(`${what}: ${gpuErrorText(e)}`);
		return r as T;
	}

	/**
	 * Drop everything queued but not submitted (after an error mid-pass): those dispatches may
	 * reference buffers the error path frees, so they must never reach the queue. The uniform
	 * buffers kept for reuse go too: after an error one of them may be a buffer the device could
	 * not create (out of memory), which stays invalid and would fail every pass that took it.
	 */
	discard() {
		this.pending = [];
		this.encoder = null;
		// what was submitted still runs, so the next pace() waits for it, but its failure is reported
		this.ahead = this.ahead?.catch(() => {}) ?? null;
		for (const b of this.transient) b.destroy();
		this.transient = [];
		// the open ones were never submitted, the pooled ones are idle: no GPU work reads them
		for (const b of this.uniformsOpen) b.destroy();
		this.uniformsOpen = [];
		for (const b of this.uniformPool) b.destroy();
		this.uniformPool = [];
		this.era++;
		this.pendingReads = [];
		this.qlabels = [];
		this.qn = 0;
	}

	resetPeak() {
		this.peak = this.bytes;
	}

	pipeline(code: string, label = 'kernel'): GPUComputePipeline {
		let p = this.pipelines.get(code);
		if (!p) {
			const module = this.device.createShaderModule({ code, label });
			p = this.device.createComputePipeline({
				layout: 'auto',
				compute: { module, entryPoint: 'main' },
				label
			});
			this.pipelines.set(code, p);
		}
		return p;
	}

	private layout(p: GPUComputePipeline): GPUBindGroupLayout {
		let l = this.layouts.get(p);
		if (!l) {
			l = p.getBindGroupLayout(0);
			this.layouts.set(p, l);
		}
		return l;
	}

	/** Compile pipelines ahead of use (createComputePipelineAsync) so the first forward does not stall. */
	async warm(codes: [string, string][]) {
		await Promise.all(
			codes.map(async ([code, label]) => {
				if (this.pipelines.has(code)) return;
				const module = this.device.createShaderModule({ code, label });
				const p = await this.device.createComputePipelineAsync({
					layout: 'auto',
					compute: { module, entryPoint: 'main' },
					label
				});
				this.pipelines.set(code, p);
			})
		);
	}

	/**
	 * Queue a dispatch. `buffers` bind to @binding(0..n-1) of group 0; when `params` is given it
	 * binds as a uniform at @binding(n).
	 */
	dispatch(
		code: string,
		buffers: Binding[],
		params: ArrayBuffer | ArrayBufferView | null,
		wg: [number, number?, number?] | number,
		label = 'kernel'
	) {
		const w: [number, number, number] =
			typeof wg === 'number' ? [wg, 1, 1] : [wg[0], wg[1] ?? 1, wg[2] ?? 1];
		if (w[0] === 0 || w[1] === 0 || w[2] === 0) return;
		const maxWg = this.info.limits.maxComputeWorkgroupsPerDimension;
		if (w[0] > maxWg || w[1] > maxWg || w[2] > maxWg)
			throw new Error(`${label}: workgroup count ${w.join('x')} exceeds ${maxWg}`);
		const p =
			params == null
				? null
				: params instanceof ArrayBuffer
					? params
					: (params.buffer.slice(
							params.byteOffset,
							params.byteOffset + params.byteLength
						) as ArrayBuffer);
		if (this.rec) {
			this.rec.push({ code, buffers, params: p, wg: w, label });
			return;
		}
		this.pending.push({ pipeline: this.pipeline(code, label), buffers, params: p, wg: w, label });
	}

	private dynPipeline(code: string, label: string) {
		let d = this.dynPipelines.get(code);
		if (!d) {
			const layout = this.device.createBindGroupLayout({ entries: layoutEntries(code), label });
			const module = this.device.createShaderModule({ code, label });
			const pipeline = this.device.createComputePipeline({
				layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout], label }),
				compute: { module, entryPoint: 'main' },
				label
			});
			d = { pipeline, layout };
			this.dynPipelines.set(code, d);
		}
		return d;
	}

	/**
	 * Record the dispatches fn() makes (it may only dispatch: nothing runs or is queued) as a
	 * Graph: explicit-layout pipelines, one bind group per distinct pipeline and bindings, and a
	 * persistent uniform buffer with each dispatch's params at a 256-byte-aligned dynamic offset.
	 * The graph holds its bindings' buffers by reference: it is valid while they live. Free it
	 * with dropGraph.
	 */
	record(fn: () => void): Graph {
		this.alive();
		if (this.rec) throw new Error('record() does not nest');
		this.rec = [];
		this.recCuts = [];
		let list: RecordedDispatch[];
		const cuts = this.recCuts;
		try {
			fn();
		} finally {
			list = this.rec;
			this.rec = null;
		}
		const stride = Math.max(256, this.device.limits.minUniformBufferOffsetAlignment);
		const n = list.filter((d) => d.params).length;
		const uniforms = n
			? this.buffer(n * stride, 'graph.uniforms', GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST)
			: null;
		const packed = new Uint8Array(n * stride);
		const groups = new Map<string, GPUBindGroup>();
		const ids = new Map<GPUBuffer, number>();
		const id = (b: GPUBuffer) => {
			let i = ids.get(b);
			if (i === undefined) ids.set(b, (i = ids.size));
			return i;
		};
		const cmds: Graph['cmds'] = [];
		let uo = 0;
		for (const d of list) {
			const { pipeline, layout } = this.dynPipeline(d.code, d.label);
			const size = d.params ? Math.min(stride, d.params.byteLength) : 0;
			const key = [
				d.code,
				size,
				...d.buffers.map((b) =>
					b instanceof GPUBuffer ? id(b) : `${id(b.buffer)}@${b.offset ?? 0}+${b.size ?? ''}`
				)
			].join('|');
			let bg = groups.get(key);
			if (!bg) {
				const entries: GPUBindGroupEntry[] = d.buffers.map((b, i) => ({
					binding: i,
					resource: b instanceof GPUBuffer ? { buffer: b } : b
				}));
				if (d.params)
					entries.push({
						binding: d.buffers.length,
						resource: { buffer: uniforms!, offset: 0, size }
					});
				bg = this.device.createBindGroup({ layout, entries, label: d.label });
				groups.set(key, bg);
			}
			let offset: number | null = null;
			if (d.params) {
				packed.set(new Uint8Array(d.params, 0, size), uo);
				offset = uo;
				uo += stride;
			}
			cmds.push({ pipeline, bg, offset, wg: d.wg });
		}
		if (uniforms) this.device.queue.writeBuffer(uniforms, 0, packed);
		return { cmds, uniforms, cuts };
	}

	/** Queue a recorded graph (after whatever is queued already). */
	replay(g: Graph) {
		this.alive();
		this.flushDispatches();
		this.encode(g, 0, g.cmds.length);
	}

	/**
	 * Paced replay (see `paced`): the graph a slice of `layers` layers at a time, each handed over by
	 * pace(); the last is left queued (the caller's readback submits and waits for it).
	 */
	async replayPaced(g: Graph, layers: number) {
		this.alive();
		this.flushDispatches();
		// a cut ends a layer: a slice ends at every `layers`-th one, the last at the end
		const ends = g.cuts.filter((_, i) => (i + 1) % layers === 0);
		ends.push(g.cmds.length);
		let start = 0;
		for (const end of ends) {
			if (end <= start) continue;
			if (start > 0) await this.pace();
			this.encode(g, start, end);
			start = end;
		}
	}

	private encode(g: Graph, start: number, end: number) {
		const pass = this.enc().beginComputePass();
		for (let i = start; i < end; i++) {
			const c = g.cmds[i];
			pass.setPipeline(c.pipeline);
			if (c.offset === null) pass.setBindGroup(0, c.bg);
			else pass.setBindGroup(0, c.bg, [c.offset]);
			pass.dispatchWorkgroups(c.wg[0], c.wg[1], c.wg[2]);
		}
		pass.end();
	}

	/**
	 * Paced mode, for phones: a GPU that also draws the screen, and that cannot pause a long
	 * compute job to draw a frame, freezes the display while a pass runs (minutes, for a song).
	 * Paced, the passes queue a layer or a few hundred rows at a time, never more than two such
	 * pieces (`pace`, `replayPaced`), so the display gets the GPU between them.
	 * Only how the work is cut up and scheduled changes: results stay bit for bit the same.
	 */
	paced = false;

	/** Paced: settles when the GPU has run the piece submitted last. */
	private ahead: Promise<unknown> | null = null;

	/**
	 * Paced: submit what is queued, then wait for the piece before it: one runs while the next
	 * waits its turn, so the GPU never idles for a round trip to this thread, and never has more
	 * than two pieces. Not paced, or nothing queued: nothing.
	 */
	async pace() {
		if (!this.paced || !(this.pending.length || this.encoder)) return;
		this.alive();
		this.submit();
		const before = this.ahead;
		this.ahead = this.device.queue.onSubmittedWorkDone();
		// awaited by the next pace(), if there is one: a failure before that is not unhandled
		this.ahead.catch(() => {});
		try {
			await before;
		} catch (e) {
			this.check(e);
			throw e;
		}
		this.check();
	}

	/** The end of a layer while recording: the graph keeps it (replayPaced's slices). */
	cut() {
		if (this.rec) this.recCuts.push(this.rec.length);
	}
	private recCuts: number[] = [];

	/** Free a graph's uniform buffer (submitted replays keep it alive until they complete). */
	dropGraph(g: Graph) {
		this.free(g.uniforms);
		g.uniforms = null;
		g.cmds = [];
		g.cuts = [];
	}

	copy(src: GPUBuffer, srcOff: number, dst: GPUBuffer, dstOff: number, size: number) {
		if (this.rec) throw new Error('record(): only dispatches can be recorded');
		this.flushDispatches();
		this.enc().copyBufferToBuffer(src, srcOff, dst, dstOff, size);
	}

	private enc(): GPUCommandEncoder {
		if (!this.encoder) this.encoder = this.device.createCommandEncoder();
		return this.encoder;
	}

	private flushDispatches() {
		if (!this.pending.length) return;
		const list = this.pending;
		this.pending = [];
		// Pack every uniform block at a 256-byte stride into one buffer
		const stride = 256;
		let need = 0;
		for (const d of list) if (d.params) need += stride;
		let ubuf: GPUBuffer | null = null;
		if (need) {
			// a buffer of its own per flush (earlier flushes of this submit still read theirs),
			// taken from the pool of buffers whose submits completed
			ubuf = this.takeUniforms(need);
			if (this.ustage.byteLength < need) this.ustage = new Uint8Array(need);
			const dst = this.ustage;
			let o = 0;
			for (const d of list) {
				if (!d.params) continue;
				const n = Math.min(stride, d.params.byteLength);
				dst.set(new Uint8Array(d.params, 0, n), o);
				dst.fill(0, o + n, o + stride);
				o += stride;
			}
			this.device.queue.writeBuffer(ubuf, 0, dst, 0, need);
			this.uniformsOpen.push(ubuf);
		}
		const enc = this.enc();
		const profiling = !!this.profile && !!this.querySet;
		let pass = profiling ? null : enc.beginComputePass();
		let uo = 0;
		for (const d of list) {
			const entries: GPUBindGroupEntry[] = d.buffers.map((b, i) => ({
				binding: i,
				resource: b instanceof GPUBuffer ? { buffer: b } : b
			}));
			if (d.params) {
				entries.push({
					binding: d.buffers.length,
					resource: { buffer: ubuf!, offset: uo, size: Math.min(stride, d.params.byteLength) }
				});
				uo += stride;
			}
			const bg = this.device.createBindGroup({ layout: this.layout(d.pipeline), entries });
			if (profiling) {
				pass = enc.beginComputePass({
					timestampWrites: {
						querySet: this.querySet!,
						beginningOfPassWriteIndex: this.qn * 2,
						endOfPassWriteIndex: this.qn * 2 + 1
					}
				});
				this.qlabels.push(d.label);
				this.qn++;
			}
			pass!.setPipeline(d.pipeline);
			pass!.setBindGroup(0, bg);
			pass!.dispatchWorkgroups(d.wg[0], d.wg[1], d.wg[2]);
			if (profiling) {
				pass!.end();
				if (this.qn * 2 >= QUERY_CAP) this.resolveQueries(enc);
			}
		}
		if (!profiling) pass!.end();
	}

	/** Uniform buffers free for reuse: every submit that read them has completed. */
	private uniformPool: GPUBuffer[] = [];
	/** Uniform buffers of dispatches recorded but not submitted yet. */
	private uniformsOpen: GPUBuffer[] = [];
	/** Bumped by discard(): uniform buffers submitted before it are not pooled afterwards. */
	private era = 0;
	private ustage = new Uint8Array(0);

	/** A pooled uniform buffer of at least `bytes` (sizes are powers of two from 4 KiB). */
	private takeUniforms(bytes: number): GPUBuffer {
		const i = this.uniformPool.findIndex((b) => b.size >= bytes);
		if (i >= 0) return this.uniformPool.splice(i, 1)[0];
		let size = 4096;
		while (size < bytes) size *= 2;
		return this.device.createBuffer({
			size,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
			label: 'uniforms'
		});
	}

	/** Back to the pool (at most 32 kept; the smallest go first), unless discard() ran since. */
	private returnUniforms(bufs: GPUBuffer[], era: number) {
		if (this.destroyed) return;
		if (era !== this.era) {
			for (const b of bufs) b.destroy();
			return;
		}
		this.uniformPool.push(...bufs);
		this.uniformPool.sort((a, b) => a.size - b.size);
		while (this.uniformPool.length > 32) this.uniformPool.shift()!.destroy();
	}

	private transient: GPUBuffer[] = [];
	private qn = 0;
	private qlabels: string[] = [];
	private resolves: Promise<void>[] = [];

	private resolveQueries(enc: GPUCommandEncoder) {
		if (!this.qn || !this.querySet) return;
		const n = this.qn * 2;
		const res = this.device.createBuffer({
			size: n * 8,
			usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC
		});
		const rd = this.device.createBuffer({
			size: n * 8,
			usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
		});
		enc.resolveQuerySet(this.querySet, 0, n, res, 0);
		enc.copyBufferToBuffer(res, 0, rd, 0, n * 8);
		const labels = this.qlabels;
		this.qlabels = [];
		this.qn = 0;
		this.pendingReads.push(async () => {
			await rd.mapAsync(GPUMapMode.READ);
			const t = new BigInt64Array(rd.getMappedRange());
			for (let i = 0; i < labels.length; i++) {
				const ms = Number(t[2 * i + 1] - t[2 * i]) / 1e6;
				this.profile?.set(labels[i], (this.profile.get(labels[i]) ?? 0) + ms);
			}
			rd.unmap();
			rd.destroy();
			res.destroy();
		});
	}
	private pendingReads: (() => Promise<void>)[] = [];

	setProfiling(on: boolean) {
		if (on && this.device.features.has('timestamp-query')) {
			this.querySet ??= this.device.createQuerySet({ type: 'timestamp', count: QUERY_CAP });
			this.profile = new Map();
		} else {
			this.profile = null;
		}
	}

	/** Submit everything queued so far. */
	submit() {
		this.flushDispatches();
		if (this.profile && this.querySet) this.resolveQueries(this.enc());
		if (this.encoder) {
			this.device.queue.submit([this.encoder.finish()]);
			this.encoder = null;
		}
		// freed while that work was queued: submitted now, it keeps them alive until it completes
		for (const b of this.transient) b.destroy();
		this.transient = [];
		if (this.uniformsOpen.length) {
			const u = this.uniformsOpen;
			const era = this.era;
			this.uniformsOpen = [];
			void this.device.queue.onSubmittedWorkDone().then(
				() => this.returnUniforms(u, era),
				() => {}
			);
		}
		if (this.pendingReads.length) {
			const r = this.pendingReads;
			this.pendingReads = [];
			this.resolves.push(...r.map((f) => f()));
		}
	}

	async profileResults(): Promise<Map<string, number> | null> {
		await Promise.all(this.resolves);
		this.resolves = [];
		return this.profile;
	}

	/** Submit and read back `size` bytes of `src` at `offset`. */
	async read(src: GPUBuffer, offset: number, size: number): Promise<ArrayBuffer> {
		this.alive();
		const n = Math.ceil(size / 4) * 4;
		// one persistent map-read buffer (grown when needed); a read that overlaps another one
		// in flight takes a buffer of its own
		const temp = this.readBusy;
		let rd: GPUBuffer;
		if (temp) rd = this.mapReadBuffer(n);
		else {
			if (!this.readBuf || this.readBuf.size < n) {
				this.readBuf?.destroy();
				this.readBuf = null;
				this.readBuf = this.mapReadBuffer(Math.max(n, 1 << 16));
			}
			rd = this.readBuf;
			this.readBusy = true;
		}
		let ok = false;
		try {
			this.flushDispatches();
			this.enc().copyBufferToBuffer(src, offset, rd, 0, n);
			this.submit();
			await rd.mapAsync(GPUMapMode.READ, 0, n);
			this.check();
			const out = rd.getMappedRange(0, n).slice(0, size);
			ok = true;
			return out;
		} catch (e) {
			// a mapping the browser refused: its cause is the error to report (see check)
			this.check(e);
			throw e;
		} finally {
			if (temp) rd.destroy();
			else {
				// not kept after a failure: if it is a buffer the device could not create (out of
				// memory) it stays invalid, and every later read would fail on it
				if (ok) rd.unmap();
				else {
					rd.destroy();
					this.readBuf = null;
				}
				this.readBusy = false;
			}
		}
	}

	private readBuf: GPUBuffer | null = null;
	private readBusy = false;

	private mapReadBuffer(size: number): GPUBuffer {
		return this.device.createBuffer({
			size,
			usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
			label: 'readback'
		});
	}

	async readF32(src: GPUBuffer, offsetFloats: number, count: number): Promise<Float32Array> {
		return new Float32Array(await this.read(src, offsetFloats * 4, count * 4));
	}

	write(dst: GPUBuffer, offset: number, data: ArrayBufferView | ArrayBuffer) {
		const u8 =
			data instanceof ArrayBuffer
				? new Uint8Array(data)
				: new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		// writeBuffer needs a multiple of 4 bytes
		if (u8.byteLength % 4) {
			const p = new Uint8Array(Math.ceil(u8.byteLength / 4) * 4);
			p.set(u8);
			this.device.queue.writeBuffer(dst, offset, p);
		} else this.device.queue.writeBuffer(dst, offset, u8);
	}

	/** Wait for the queue to drain (and surface a lost device). */
	async sync() {
		this.alive();
		this.submit();
		try {
			await this.device.queue.onSubmittedWorkDone();
		} catch (e) {
			this.check(e);
			throw e;
		}
		this.check();
	}

	private alive() {
		if (this.destroyed) throw new Error('The WebGPU engine was disposed.');
		if (this.lost) throw new Error(`WebGPU device lost: ${this.lost}`);
	}

	/**
	 * Throw what went wrong on the device since the last check: its loss, or the first uncaptured
	 * error. Also when the browser rejects an awaited call: it words that by the call ("Failed to
	 * execute 'mapAsync'", "Instance dropped"), while the cause is one of these two.
	 */
	private check(cause?: unknown) {
		// the browser's own rejection, when there is one, stays attached for the console
		const opts = cause === undefined ? undefined : { cause };
		if (this.lost) throw new Error(`WebGPU device lost: ${this.lost}`, opts);
		if (this.error) {
			const e = this.error;
			this.error = null;
			throw new Error(`WebGPU error: ${e}`, opts);
		}
	}

	/** Release every buffer and the device. Safe on a lost device and when called twice. */
	destroy() {
		this.discard();
		this.readBuf?.destroy();
		this.readBuf = null;
		for (const b of this.live.keys()) b.destroy();
		this.live.clear();
		this.serial.clear();
		this.bytes = 0;
		this.pipelines.clear();
		this.querySet?.destroy();
		this.querySet = null;
		this.profile = null;
		this.resolves = [];
		try {
			this.device?.destroy();
		} catch {
			/* a lost device may refuse; nothing is left to release */
		}
		this.destroyed = true;
		this.device = undefined as unknown as GPUDevice;
	}
}

const QUERY_CAP = 4096;

/** Little helper to build uniform blocks: u32 / i32 / f32 fields in declaration order. */
export class Params {
	private buf = new ArrayBuffer(256);
	private dv = new DataView(this.buf);
	private o = 0;
	u(v: number) {
		this.dv.setUint32(this.o, v >>> 0, true);
		this.o += 4;
		return this;
	}
	i(v: number) {
		this.dv.setInt32(this.o, v | 0, true);
		this.o += 4;
		return this;
	}
	f(v: number) {
		this.dv.setFloat32(this.o, v, true);
		this.o += 4;
		return this;
	}
	get data(): ArrayBuffer {
		return this.buf.slice(0, Math.max(16, Math.ceil(this.o / 16) * 16));
	}
}

export function p(...fields: (number | ['f', number] | ['i', number])[]): ArrayBuffer {
	const pr = new Params();
	for (const f of fields) {
		if (typeof f === 'number') pr.u(f);
		else if (f[0] === 'f') pr.f(f[1]);
		else pr.i(f[1]);
	}
	return pr.data;
}
