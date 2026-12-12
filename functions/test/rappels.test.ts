import { beforeEach, describe, expect, it } from 'vitest';
import { calculerAlertes } from '../src/handlers/alertes.js';
import { creerEtudiant } from '../src/handlers/etudiants.js';
import { creerRappel, modifierRappel, notifierRappelsDus } from '../src/handlers/rappels.js';
import { relancerPaiement } from '../src/handlers/relances.js';
import { tableauDeBordAdmin } from '../src/handlers/tableauDeBord.js';
import { acteur, appeler, attendreErreur, doc, liste, referentiel, reinitialiser, type ActeurTest } from './aide.js';

describe('Rappels de paiement programmés', () => {
    let finance: ActeurTest;
    let admin: ActeurTest;
    let etudiantId: string;
    let inscriptionId: string;
    beforeEach(async () => {
        await reinitialiser();
        await referentiel();
        finance = await acteur('finance');
        admin = await acteur('admin');
        await appeler(creerEtudiant, {
            nom: 'Ba', prenom: 'Awa', email: 'awa@example.com', statut: 'Actif', formationId: 'DGC', anneeId: '2026-2027', anneeParcours: 1, ueIds: ['TEC111'],
        }, admin);
        const [inscription] = await liste('inscriptions');
        inscriptionId = inscription.id;
        etudiantId = inscription.etudiantId;
    });

    it('programme un rappel pour un étudiant, sans rien envoyer avant la date', async () => {
        const { id } = await appeler(creerRappel, { etudiantId, inscriptionId, dateRappel: '2099-02-01', note: 'Solde promis en février' }, finance);
        expect(await doc(`rappels/${id}`)).toMatchObject({ etudiantNom: 'Awa Ba', statut: 'À faire', dateRappel: '2099-02-01', notifieLe: null });
        expect((await calculerAlertes({ role: 'finance', etudiantId: null, enseignantId: null })).some((a) => a.type === 'rappel')).toBe(false);
        expect(await notifierRappelsDus('2099-01-31')).toBe(0);
        expect((await liste('journalAudit')).some((a) => a.modele === 'Rappel')).toBe(true);
    });

    it('le jour venu : alerte, tâche du tableau de bord et un seul e-mail à son auteur, sans nom d’étudiant', async () => {
        const { id } = await appeler(creerRappel, { etudiantId, dateRappel: '2026-02-01' }, finance);
        await appeler(creerRappel, { dateRappel: '2026-02-01', note: 'Relancer tout le monde' }, finance);
        const alertes = (await calculerAlertes({ role: 'finance', etudiantId: null, enseignantId: null })).filter((a) => a.type === 'rappel');
        expect(alertes).toHaveLength(2);
        expect(alertes.map((a) => a.message).join(' ')).toContain('Awa Ba — prévu le 01/02/2026');
        const taches = (await appeler(tableauDeBordAdmin, { anneeId: '2026-2027' }, admin)).aFaire as { cle: string; titre: string }[];
        expect(taches.find((t) => t.cle === 'rappels')?.titre).toBe('Envoyer 2 rappels de paiement programmés');

        expect(await notifierRappelsDus('2026-02-01')).toBe(1);
        expect(await notifierRappelsDus('2026-02-02')).toBe(0);
        const emails = (await liste('journalEmails')).filter((e) => e.type === 'Rappel interne');
        expect(emails).toHaveLength(1);
        expect(emails[0]).toMatchObject({ destinataire: `${finance.uid}@insec.test`, lien: '/rappels' });
        expect(emails[0].message).not.toContain('Ba');

        await appeler(modifierRappel, { id, statut: 'Fait' }, finance);
        expect(await doc(`rappels/${id}`)).toMatchObject({ statut: 'Fait', faitPar: finance.uid });
        expect((await calculerAlertes({ role: 'finance', etudiantId: null, enseignantId: null })).filter((a) => a.type === 'rappel')).toHaveLength(1);
    });

    it('envoie la relance depuis le rappel et le classe comme fait dans la même opération', async () => {
        const { id } = await appeler(creerRappel, { etudiantId, inscriptionId, dateRappel: '2026-02-01' }, finance);
        const resultat = await appeler(relancerPaiement, { inscriptionId, rappelId: id }, finance);
        expect(resultat.message).toBe('Rappel envoyé à l’étudiant et classé comme fait.');
        expect(await doc(`rappels/${id}`)).toMatchObject({ statut: 'Fait', relanceEnvoyee: true, faitPar: finance.uid });
        expect((await liste('journalEmails')).filter((e) => e.type === 'Relance')).toHaveLength(1);
        expect((await calculerAlertes({ role: 'finance', etudiantId: null, enseignantId: null })).some((a) => a.type === 'rappel')).toBe(false);
    });

    it('refuse d’envoyer depuis un rappel déjà traité ou lié à une autre inscription', async () => {
        const { id } = await appeler(creerRappel, { etudiantId, inscriptionId, dateRappel: '2026-02-01' }, finance);
        await appeler(modifierRappel, { id, statut: 'Annulé' }, finance);
        await attendreErreur(appeler(relancerPaiement, { inscriptionId, rappelId: id }, finance), 'failed-precondition');
        const general = await appeler(creerRappel, { dateRappel: '2026-02-01' }, finance);
        await attendreErreur(appeler(relancerPaiement, { inscriptionId, rappelId: general.id }, finance), 'failed-precondition');
        expect((await liste('journalEmails')).filter((e) => e.type === 'Relance')).toHaveLength(0);
    });

    it('un rappel reporté est de nouveau signalé à sa nouvelle date', async () => {
        const { id } = await appeler(creerRappel, { etudiantId, dateRappel: '2026-02-01' }, finance);
        await notifierRappelsDus('2026-02-01');
        await appeler(modifierRappel, { id, dateRappel: '2026-03-01' }, finance);
        expect(await doc(`rappels/${id}`)).toMatchObject({ dateRappel: '2026-03-01', notifieLe: null });
    });

    it('refuse une inscription d’un autre étudiant et une date invalide', async () => {
        await appeler(creerEtudiant, {
            nom: 'Diallo', prenom: 'Sidi', email: 'sidi@example.com', statut: 'Actif', formationId: 'DGC', anneeId: '2026-2027', anneeParcours: 1, ueIds: ['TEC111'],
        }, admin);
        const autre = (await liste('inscriptions')).find((i) => i.id !== inscriptionId)!;
        await attendreErreur(appeler(creerRappel, { etudiantId, inscriptionId: autre.id, dateRappel: '2027-02-01' }, finance), 'failed-precondition');
        await attendreErreur(appeler(creerRappel, { etudiantId, dateRappel: 'février' }, finance), 'invalid-argument', 'dateRappel');
    });

    it('réserve la gestion des rappels à la finance et à l’administration', async () => {
        const { id } = await appeler(creerRappel, { etudiantId, dateRappel: '2027-02-01' }, admin);
        for (const role of ['consultation', 'admin_lecture', 'enseignant', 'etudiant'] as const) {
            await attendreErreur(appeler(creerRappel, { etudiantId, dateRappel: '2027-02-01' }, await acteur(role)), 'permission-denied');
            await attendreErreur(appeler(modifierRappel, { id, statut: 'Annulé' }, await acteur(role)), 'permission-denied');
        }
    });
});
