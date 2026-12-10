import { HttpsError } from 'firebase-functions/v2/https';
import { operation } from '../lib/contexte.js';
import { col, nomComplet, type Doc } from '../lib/donnees.js';
import { db, Timestamp } from '../lib/firebase.js';
import { s, valider, z } from '../lib/validation.js';
import { rappelsDus } from './rappels.js';
import {
    ANNEE_ACADEMIQUE_PAR_DEFAUT, ANNEES_ACADEMIQUES_VISIBLES, estRecouvrable, formaterMontant, horaireExamen, montantEnRetard, montantNet,
    ROLES_VISION_ADMIN, soldeRestant, STATUTS_ETUDIANT,
} from '../shared/domaine.js';

const arrondi = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const JOUR = 24 * 3600 * 1000;

/** Une action concrète à faire, affichée en tête du tableau de bord. */
export interface TacheAFaire {
    cle: string;
    niveau: 'danger' | 'warning' | 'info';
    titre: string;
    detail: string;
    lien: string;
}
const ORDRE_NIVEAU = { danger: 0, warning: 1, info: 2 } as const;
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const taux = (valides: number, total: number) => (total ? arrondi((valides / total) * 100) : 0);

export const tableauDeBordAdmin = operation('tableauDeBordAdmin', ROLES_VISION_ADMIN, async (donnees) => {
    const v = valider(z.object({ anneeId: s.texteOptionnel(50) }), donnees);
    const anneesVisibles = new Set<string>(ANNEES_ACADEMIQUES_VISIBLES);
    const annees = (await col.annees().get()).docs
        .map((d) => ({ id: d.id, libelle: d.get('libelle') as string }))
        .filter((a) => anneesVisibles.has(a.libelle))
        .sort((a, b) => a.libelle.localeCompare(b.libelle));
    const anneeParDefaut = annees.find((a) => a.libelle === ANNEE_ACADEMIQUE_PAR_DEFAUT);
    const anneeId = v.anneeId ?? anneeParDefaut?.id ?? null;
    if (anneeId && !annees.some((a) => a.id === anneeId)) throw new HttpsError('invalid-argument', 'Année académique invalide.');

    const [inscriptionsSnap, formationsSnap, resultatsSnap, examensSnap, versementsSnap, uesSnap] = await Promise.all([
        anneeId ? col.inscriptions().where('anneeId', '==', anneeId).get() : col.inscriptions().get(),
        col.formations().get(),
        anneeId ? col.resultats().where('anneeId', '==', anneeId).where('note', '!=', null).get() : col.resultats().where('note', '!=', null).get(),
        col.examens().where('statut', '==', 'Planifié').where('dateExamen', '>=', Timestamp.now())
            .where('dateExamen', '<=', Timestamp.fromMillis(Date.now() + 30 * 24 * 3600 * 1000)).orderBy('dateExamen').get(),
        col.versements().where('statut', '==', 'Validée')
            .where('dateVersement', '>=', `${new Date().getUTCFullYear()}-01-01`).where('dateVersement', '<=', `${new Date().getUTCFullYear()}-12-31`).get(),
        col.ues().get(),
    ]);
    const inscriptions = inscriptionsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as (Doc & { id: string })[];
    const idsInscriptions = new Set(inscriptions.map((i) => i.id));
    const formations = new Map(formationsSnap.docs.map((d) => [d.id, d.data() as Doc]));
    const ues = new Map(uesSnap.docs.map((d) => [d.id, d.data() as Doc]));
    const resultats = resultatsSnap.docs.map((d) => d.data()).filter((r) => idsInscriptions.has(r.inscriptionId));

    // BUMEX est un financement interne, suivi séparément de l’argent à recouvrer auprès des élèves ;
    // les inscriptions annulées ne sont plus facturées.
    const inscriptionsChargeEtudiants = inscriptions.filter((i) => estRecouvrable(i as never));
    const sommeEtudiants = (f: (i: Doc) => number) => inscriptionsChargeEtudiants.reduce((t, i) => t + f(i), 0);
    const montantFacture = sommeEtudiants((i) => montantNet(i as never));
    const encaisses = sommeEtudiants((i) => i.totalVerse ?? 0);
    const resteARecouvrer = sommeEtudiants((i) => soldeRestant(i as never));
    const retard = sommeEtudiants((i) => montantEnRetard(i as never));

    const parDiplome = new Map<string, Doc[]>();
    inscriptions.forEach((i) => {
        const code = formations.get(i.formationId)?.code ?? '—';
        parDiplome.set(code, [...(parDiplome.get(code) ?? []), i]);
    });
    const performanceDiplomes = [...parDiplome].map(([code, groupe]) => {
        const ids = new Set(groupe.map((i) => i.id));
        const notes = resultats.filter((r) => ids.has(r.inscriptionId));
        const valides = notes.filter((r) => r.valide).length;
        return { code, inscrits: new Set(groupe.map((i) => i.etudiantId)).size, notes: notes.length, valides, taux: taux(valides, notes.length) };
    });

    const parUe = new Map<string, Doc[]>();
    resultats.forEach((r) => parUe.set(r.ueId, [...(parUe.get(r.ueId) ?? []), r]));
    const performanceUes = [...parUe]
        .map(([ueId, notes]) => ({
            code: ues.get(ueId)?.code ?? ueId,
            libelle: ues.get(ueId)?.libelle ?? '',
            notes: notes.length,
            moyenne: arrondi(notes.reduce((t, r) => t + r.note, 0) / notes.length, 2),
            taux: taux(notes.filter((r) => r.valide).length, notes.length),
        }))
        .sort((a, b) => b.taux - a.taux)
        .slice(0, 8);

    const aSuivre = inscriptionsChargeEtudiants.filter((i) => soldeRestant(i as never) > 0)
        .sort((a, b) => montantEnRetard(b as never) - montantEnRetard(a as never)).slice(0, 8);
    const etudiantsImpayes = aSuivre.length ? await db.getAll(...aSuivre.map((i) => col.etudiants().doc(i.etudiantId))) : [];
    const impayes = aSuivre.map((i, n) => ({
        inscriptionId: i.id, etudiantId: i.etudiantId, etudiant: nomComplet(etudiantsImpayes[n]?.data()),
        formation: formations.get(i.formationId)?.code ?? '—', solde: soldeRestant(i as never), retard: montantEnRetard(i as never),
    }));

    const examensProchains = examensSnap.docs.filter((e) => !anneeId || e.get('anneeId') === anneeId).slice(0, 6).map((e) => ({
        id: e.id, ue: ues.get(e.get('ueId'))?.code ?? '', dateExamen: e.get('dateExamen').toDate().toISOString(), salle: e.get('salle') ?? null,
    }));

    const paiements12 = Array.from({ length: 12 }, () => 0);
    versementsSnap.docs.filter((d) => idsInscriptions.has(d.get('inscriptionId')))
        .forEach((d) => (paiements12[Number(String(d.get('dateVersement')).slice(5, 7)) - 1] += d.get('montant')));

    const comptages = await Promise.all([
        ...STATUTS_ETUDIANT.map((statut) => col.etudiants().where('statut', '==', statut).count().get()),
        col.etudiants().count().get(),
    ]);
    const repartition = Object.fromEntries(STATUTS_ETUDIANT.map((statut, n) => [statut, comptages[n].data().count]));
    const totalEtudiants = comptages[STATUTS_ETUDIANT.length].data().count;
    const etudiantsInscrits = new Set(inscriptions.filter((i) => i.statut === 'active').map((i) => i.etudiantId)).size;
    const etudiantsAvecDossierAnnee = new Set(inscriptions.map((i) => i.etudiantId)).size;
    const etudiantsSansInscription = Math.max(0, etudiantsAvecDossierAnnee - etudiantsInscrits);

    // --- À faire aujourd'hui ---
    const aFaire: TacheAFaire[] = [];
    const lienFinances = `/finances${anneeId ? `?annee=${anneeId}` : ''}`;
    const enRetard = inscriptionsChargeEtudiants.filter((i) => montantEnRetard(i as never) > 0);
    if (enRetard.length) aFaire.push({
        cle: 'retards', niveau: 'danger', titre: `Relancer ${pluriel(enRetard.length, 'étudiant')} en retard de paiement`,
        detail: `${formaterMontant(retard)} MRU d’échéances dépassées.`, lien: lienFinances,
    });
    const rappels = await rappelsDus();
    if (rappels.length) aFaire.push({
        cle: 'rappels', niveau: 'warning', titre: `Envoyer ${pluriel(rappels.length, 'rappel')} de paiement programmé${rappels.length > 1 ? 's' : ''}`,
        detail: rappels.map((r) => r.etudiantNom ?? 'Tous les étudiants').slice(0, 3).join(', ') + (rappels.length > 3 ? '…' : '') + '.', lien: '/rappels',
    });
    const aChiffrer = inscriptions.filter((i) => i.statut === 'active' && estRecouvrable(i as never) && (i.montantDu ?? 0) <= 0);
    if (aChiffrer.length) aFaire.push({
        cle: 'a-chiffrer', niveau: 'warning', titre: `Fixer le montant de ${pluriel(aChiffrer.length, 'inscription')}`,
        detail: 'Inscriptions actives sans montant dû (« À chiffrer »).', lien: lienFinances,
    });
    const [enAttenteSnap, piecesSnap, examensPassesSnap] = await Promise.all([
        col.versements().where('statut', '==', 'En attente').get(),
        col.pieces().where('statut', '==', 'À vérifier').count().get(),
        col.examens().where('dateExamen', '>=', Timestamp.fromMillis(Date.now() - 60 * JOUR))
            .where('dateExamen', '<=', Timestamp.fromMillis(Date.now() - 2 * JOUR)).get(),
    ]);
    const enAttente = enAttenteSnap.docs.filter((d) => idsInscriptions.has(d.get('inscriptionId')));
    if (enAttente.length) aFaire.push({
        cle: 'versements-en-attente', niveau: 'warning', titre: `Valider ou rejeter ${pluriel(enAttente.length, 'versement')} en attente`,
        detail: `${formaterMontant(enAttente.reduce((t, d) => t + (d.get('montant') ?? 0), 0))} MRU non comptés dans les soldes.`, lien: lienFinances,
    });
    const piecesAVerifier = piecesSnap.data().count;
    if (piecesAVerifier) aFaire.push({
        cle: 'pieces', niveau: 'info', titre: `Vérifier ${pluriel(piecesAVerifier, 'pièce')} administrative${piecesAVerifier > 1 ? 's' : ''}`,
        detail: 'Documents déposés en attente de contrôle.', lien: '/alertes',
    });
    const maintenant = Date.now();
    const prochains = examensSnap.docs.filter((e) => !anneeId || e.get('anneeId') === anneeId);
    const convocationsEnAttente = await Promise.all(prochains.map((e) =>
        col.resultats().where('examenId', '==', e.id).where('presence', '==', 'Convoqué').get()
            .then((r) => r.docs.filter((d) => d.get('convocationEnvoiStatut') !== 'Envoyée').length)));
    prochains.forEach((e, n) => {
        const code = ues.get(e.get('ueId'))?.code ?? 'Épreuve';
        const horaire = horaireExamen(e.get('dateExamen').toDate());
        const joursRestants = (e.get('dateExamen').toMillis() - maintenant) / JOUR;
        if (!e.get('sujetsRecusLe') && joursRestants <= 3) aFaire.push({
            cle: `sujets-${e.id}`, niveau: 'danger', titre: `${code} : sujets INTEC non reçus`,
            detail: `Épreuve le ${horaire}.`, lien: `/examens/${e.id}`,
        });
        if (convocationsEnAttente[n]) aFaire.push({
            cle: `convocations-${e.id}`, niveau: joursRestants <= 7 ? 'danger' : 'warning',
            titre: `${code} : envoyer ${pluriel(convocationsEnAttente[n], 'convocation')}`,
            detail: `Épreuve le ${horaire}.`, lien: `/examens/${e.id}`,
        });
    });
    examensPassesSnap.docs
        .filter((e) => e.get('statut') !== 'Annulé' && !e.get('copiesEnvoyeesLe') && (!anneeId || e.get('anneeId') === anneeId))
        .forEach((e) => aFaire.push({
            cle: `copies-${e.id}`, niveau: 'danger', titre: `${ues.get(e.get('ueId'))?.code ?? 'Épreuve'} : renvoyer les copies à l’INTEC`,
            detail: `Épreuve passée le ${horaireExamen(e.get('dateExamen').toDate())} ; envoi des copies non enregistré.`, lien: `/examens/${e.id}`,
        }));
    aFaire.sort((a, b) => ORDRE_NIVEAU[a.niveau] - ORDRE_NIVEAU[b.niveau]);

    return {
        aFaire,
        annees, anneeId, montantFacture, encaisses, resteARecouvrer, montantEnRetard: retard,
        tauxRecouvrement: montantFacture > 0 ? arrondi((encaisses / montantFacture) * 100) : 0,
        tauxReussite: taux(resultats.filter((r) => r.valide).length, resultats.length),
        performanceDiplomes, performanceUes, impayes, examensProchains, paiements12, repartition,
        totalEtudiants, etudiantsInscrits, etudiantsSansInscription, etudiantsAvecDossierAnnee,
        etudiantsActifs: repartition['Actif'] ?? 0,
        inscriptionsActives: inscriptions.filter((i) => i.statut === 'active').length,
    };
});

