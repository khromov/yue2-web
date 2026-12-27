// What stands for a kind of stem besides its colour, which never stands alone.

import type { StemKind } from '../../model';
import type { IconName } from './icons';

export function stemIcon(kind: StemKind): IconName {
	return `stem-${kind}`;
}
