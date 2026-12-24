import type { Shot } from '../stage.ts';
import { CloudShot } from './cloud.ts';
import { EndShot, HelixShot } from './end.ts';
import { HeartShot } from './heart.ts';
import { OrganShot } from './organ.ts';
import { RaceShot } from './race.ts';
import { RoseShot } from './rose.ts';
import { NameShot, PortShot } from './title.ts';

export const shots = (): Shot[] => [
	new NameShot(),
	new PortShot(),
	new RoseShot(),
	new CloudShot(),
	new RaceShot(),
	new OrganShot(),
	new HeartShot(),
	new HelixShot(),
	new EndShot()
];
