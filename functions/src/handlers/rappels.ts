import { logger } from 'firebase-functions';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { auditerModele, trace } from '../lib/audit.js';
import { operation, refuser } from '../lib/contexte.js';
import { col, exiger, nomComplet, type Doc } from '../lib/donnees.js';
import { mettreEnFileEmail } from '../lib/email.js';
import { db, FUSEAU, REGION } from '../lib/firebase.js';
import { s, valider, z } from '../lib/validation.js';
import { dateDuJour, ROLES_FINANCE, STATUTS_RAPPEL } from '../shared/domaine.js';

// Rappels de paiement programmés : l'équipe note « relancer tel étudiant (ou tout le monde) à telle date ».
// Rien n'est envoyé automatiquement aux étudiants : le jour venu, le rappel apparaît dans les alertes,
// sur le tableau de bord et dans un e-mail à son auteur, qui envoie lui-même la relance depuis la page Rappels.

export type RappelDu = Doc & { id: string };

/** Rappels « À faire » dont la date est arrivée (peu nombreux : filtrés en mémoire, sans index composite). */
export async function rappelsDus(jour = dateDuJour()): Promise<RappelDu[]> {
    return (await col.rappels().where('statut', '==', 'À faire').get()).docs
        .map((d): RappelDu => ({ id: d.id, ...d.data() }))
        .filter((r) => typeof r.dateRappel === 'string' && r.dateRappel <= jour)
        .sort((a, b) => a.dateRappel.localeCompare(b.dateRappel));
}

export const dateFr = (iso: string) => iso.split('-').reverse().join('/');

/** Programme un rappel de paiement, pour un étudiant (et éventuellement une inscription) ou pour tous. */
export const creerRappel = operation('creerRappel', ROLES_FINANCE, async (donnees, acteur) => {
    const v = valider(z.object({
        etudiantId: s.texteOptionnel(200),
        inscriptionId: s.texteOptionnel(200),
        dateRappel: s.date(),
        note: s.texteOptionnel(500),
    }), donnees);
    return db.runTransaction(async (tx) => {
        let etudiantNom: string | null = null;
        if (v.etudiantId) {
            etudiantNom = nomComplet(await exiger(tx, col.etudiants().doc(v.etudiantId), 'Étudiant introuvable.')) || null;
        }
        if (v.inscriptionId) {
            const inscription = await exiger(tx, col.inscriptions().doc(v.inscriptionId), 'Inscription introuvable.');
            if (inscription.etudiantId !== v.etudiantId) refuser('Cette inscription n’appartient pas à l’étudiant choisi.', { inscriptionId: 'Inscription d’un autre étudiant.' });
        }
        const ref = col.rappels().doc();
        const rappel = {
            etudiantId: v.etudiantId, inscriptionId: v.inscriptionId, etudiantNom, dateRappel: v.dateRappel, note: v.note,
            statut: 'À faire', faitLe: null, faitPar: null, notifieLe: null,
        };
        tx.set(ref, { ...rappel, ...trace(acteur, true) });
        auditerModele(tx, acteur, 'Rappel', ref.id, 'created', null, rappel);
        return { id: ref.id, message: `Rappel programmé pour le ${dateFr(v.dateRappel)}.` };
    });
});

/** Reporte, commente, marque comme fait ou annule un rappel. */
export const modifierRappel = operation('modifierRappel', ROLES_FINANCE, async (donnees, acteur) => {
    const v = valider(z.object({
        id: s.id(),
        dateRappel: s.date().optional(),
        note: s.texteOptionnel(500).optional(),
        statut: s.choix(STATUTS_RAPPEL).optional(),
    }), donnees);
    return db.runTransaction(async (tx) => {
        const ref = col.rappels().doc(v.id);
        const avant = await exiger(tx, ref, 'Rappel introuvable.');
        const apres: Doc = { ...avant };
        if (v.dateRappel !== undefined) apres.dateRappel = v.dateRappel;
        if (v.note !== undefined) apres.note = v.note;
        if (v.statut !== undefined) apres.statut = v.statut;
        // Reporté ou remis « À faire » : l'auteur sera de nouveau prévenu le jour venu.
        if (apres.statut === 'À faire' && (apres.dateRappel !== avant.dateRappel || avant.statut !== 'À faire')) apres.notifieLe = null;
        const termine = apres.statut !== 'À faire' && avant.statut === 'À faire';
        const modifs = {
            dateRappel: apres.dateRappel, note: apres.note ?? null, statut: apres.statut, notifieLe: apres.notifieLe ?? null,
            ...(termine ? { faitLe: dateDuJour(), faitPar: acteur.uid } : apres.statut === 'À faire' ? { faitLe: null, faitPar: null } : {}),
        };
        tx.update(ref, { ...modifs, ...trace(acteur) });
        auditerModele(tx, acteur, 'Rappel', ref.id, 'updated', avant, { ...avant, ...modifs });
        const message = apres.statut === 'Fait' ? 'Rappel marqué comme fait.' : apres.statut === 'Annulé' ? 'Rappel annulé.' : 'Rappel mis à jour.';
        return { message };
    });
});

/**
 * Prévient par e-mail l'auteur de chaque rappel arrivé à échéance (une seule fois par rappel).
 * Le message ne contient ni nom d'étudiant ni montant : tout est dans l'application.
 */
export async function notifierRappelsDus(jour = dateDuJour()): Promise<number> {
    const aNotifier = (await rappelsDus(jour)).filter((r) => !r.notifieLe && r.creePar);
    const parAuteur = new Map<string, RappelDu[]>();
    aNotifier.forEach((r) => parAuteur.set(r.creePar, [...(parAuteur.get(r.creePar) ?? []), r]));
    let envoyes = 0;
    for (const [uid, rappels] of parAuteur) {
        const profil = await col.utilisateurs().doc(uid).get();
        const email = profil.get('email') as string | undefined;
        const lot = db.batch();
        if (profil.exists && profil.get('actif') !== false && email) {
            const n = rappels.length;
            mettreEnFileEmail(lot, {
                destinataire: email,
                nomDestinataire: (profil.get('nom') as string | undefined) ?? null,
                type: 'Rappel interne',
                sujet: `INSEC · ${n > 1 ? `${n} rappels de paiement à envoyer` : 'Un rappel de paiement à envoyer'}`,
                titre: 'Rappels de paiement',
                message: `Bonjour, ${n > 1 ? `${n} rappels de paiement que vous avez programmés arrivent` : 'un rappel de paiement que vous avez programmé arrive'} `
                    + 'à échéance aujourd’hui. Ouvrez la page Rappels de la plateforme pour envoyer la relance.',
                lien: '/rappels',
                libelleLien: 'Ouvrir les rappels',
            }, `rappels-${uid}-${jour}`);
            envoyes += 1;
        }
        rappels.forEach((r) => lot.update(col.rappels().doc(r.id), { notifieLe: jour }));
        await lot.commit();
    }
    return envoyes;
}

export const rappelsQuotidiens = onSchedule({ schedule: '0 8 * * *', timeZone: FUSEAU, region: REGION }, async () => {
    const envoyes = await notifierRappelsDus();
    logger.info(`${envoyes} e-mail(s) de rappel interne mis en file.`);
});
