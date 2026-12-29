export interface IRankedPokemon {
	speciesId: string;
	moveset: Array<string>;
	score: number;
	lead: number;
	switch: number;
	charger: number;
	closer: number;
	consistency: number;
	attacker: number;
	rank: number;
	rankChange: number;
}
