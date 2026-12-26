import { expect, it } from 'vitest';

it('can be imported where there is no browser, and asks for nothing by being', async () => {
	const modules = await Promise.all([
		import('./context'),
		import('./export'),
		import('./mixdown'),
		import('./player'),
		import('./preview'),
		import('./recorder')
	]);
	const { Player } = modules[3];
	const { Preview } = modules[4];
	const { Recorder } = modules[5];
	const player = new Player({ read: () => [] });
	expect([player.state, player.beat, new Recorder(player).state]).toEqual(['stopped', 0, 'closed']);
	expect(new Preview().beat).toBe(null);
});
