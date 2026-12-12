import { describe, expect, it } from 'vitest';
import { correspondRecherche, normaliserRecherche } from '../src/shared/domaine.js';

describe('Recherche d’étudiants', () => {
    const aicha = ['Aïcha', 'Mbarek', 'aicha.mbarek@example.com', '100469037'];

    it('ignore les accents, la casse et l’ordre des mots', () => {
        expect(normaliserRecherche('  Fatimétou  SALL ')).toBe('fatimetou sall');
        for (const terme of ['mbarek', 'MBAR', 'aicha', 'Aïcha Mbarek', 'mbarek aicha', 'aïcha mb', 'ai mbarek']) {
            expect(correspondRecherche(terme, aicha), terme).toBe(true);
        }
    });

    it('trouve par e-mail ou par N° INTEC', () => {
        expect(correspondRecherche('aicha.mbarek@', aicha)).toBe(true);
        expect(correspondRecherche('100469', aicha)).toBe(true);
    });

    it('ne trouve pas un autre étudiant ni un mot absent', () => {
        expect(correspondRecherche('diallo', aicha)).toBe(false);
        expect(correspondRecherche('aicha diallo', aicha)).toBe(false);
        // Deux lettres : seulement en début de mot (« ba » ne trouve pas « Mbarek »).
        expect(correspondRecherche('ba', aicha)).toBe(false);
        expect(correspondRecherche('ba', ['Awa', 'Ba'])).toBe(true);
    });

    it('une recherche vide garde tout le monde', () => {
        expect(correspondRecherche('   ', aicha)).toBe(true);
    });
});
