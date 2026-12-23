<script lang="ts">
	import { ENGINES } from '../engines';
	import { fixed, t } from '../i18n/i18n.svelte';
	import { MODELS } from '../yue2/models';
	import { app } from './app.svelte';
	import { formatDuration, formatMs } from './format';
	import { statsOf } from './stats';

	const rows = $derived(app.takes.map((t) => ({ t, s: statsOf(t) })));
	const fmt = (v: number | undefined, digits = 1) => (v === undefined ? '–' : fixed(v, digits));
	// (inside the rows, `t` is the take)
	const remoteLabel = $derived(t('take.remote'));
</script>

{#if rows.length > 1}
	<details class="panel compare">
		<summary class="disclose"><h2>{t('compare.title')}</h2></summary>
		<p class="hint note">{t('compare.note')}</p>
		<div class="scroll">
			<table>
				<thead>
					<tr>
						<th>{t('compare.take')}</th>
						<th>{t('compare.engine')}</th>
						<th>{t('compare.model')}</th>
						<th>{t('compare.length')}</th>
						<th title={t('compare.scoreNote')}>{t('compare.score')}</th>
						<th title={t('compare.musicNote')}>{t('compare.music')}</th>
						<th title={t('compare.prefillNote')}>{t('compare.prefill')}</th>
						<th title={t('compare.soundNote')}>{t('compare.sound')}</th>
						<th title={t('compare.vaeNote')}>{t('compare.vae')}</th>
						<th>{t('compare.total')}</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as { t, s } (t.id)}
						<tr>
							<td class="name">{app.titleOf(t.request)}</td>
							<td>
								{ENGINES[t.selection.engine]?.label ?? t.selection.engine}{#if t.remote}
									· {remoteLabel}{/if}
							</td>
							<td>
								{MODELS[t.selection.model]?.params ?? t.selection.model} · {t.selection.weights}
							</td>
							<td class="mono">{formatDuration(t.seconds)}</td>
							<td class="mono">{fmt(s.scoreTokS)}</td>
							<td class="mono">
								{fmt(s.musicMsPerStep)} <span class="faint">×{s.musicStreams}</span>
							</td>
							<td class="mono">{fmt(s.prefillTokS, 0)}</td>
							<td class="mono">{s.soundSecPerEval ? formatMs(s.soundSecPerEval * 1000) : '–'}</td>
							<td class="mono">{fmt(s.decodeSecPerMin)}</td>
							<td class="mono total">{formatDuration(s.totalSec)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</details>
{/if}

<style>
	.compare summary {
		width: max-content;
	}
	.compare summary h2 {
		display: inline;
	}
	.note {
		margin: 12px 0;
	}
	.scroll {
		overflow-x: auto;
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		background: var(--bg-2);
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.78rem;
	}
	th,
	td {
		text-align: left;
		padding: 9px 12px;
		border-bottom: 1px solid var(--line);
		white-space: nowrap;
	}
	tbody tr:last-child td {
		border-bottom: none;
	}
	tbody tr:hover td {
		background: rgba(255, 255, 255, 0.02);
	}
	th {
		font-size: 0.74rem;
		font-weight: 600;
		color: var(--faint);
		background: var(--panel);
	}
	td {
		color: var(--muted);
	}
	.name {
		max-width: 180px;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--text);
	}
	.total {
		color: var(--text);
	}
</style>
