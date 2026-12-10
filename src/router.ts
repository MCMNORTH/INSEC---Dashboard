import { ROLES_ADMIN, ROLES_LECTURE, ROLES_VISION_ADMIN, type Role } from '@shared/domaine';
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { apresNavigation } from './notifications';
import { accueil, aRole, session, sessionPrete } from './session';

declare module 'vue-router' {
    interface RouteMeta {
        /** Page accessible sans connexion. */
        publique?: boolean;
        /** Page réservée aux visiteurs non connectés (connexion). */
        invite?: boolean;
        roles?: readonly Role[];
        titre?: string;
    }
}

// Pages de modification : administration seulement.
const admin = { roles: ROLES_ADMIN };
// Pages de l'administration en consultation : aussi « admin_lecture » (actions masquées dans la page).
const vision = { roles: ROLES_VISION_ADMIN };
// Pages consultables en lecture seule (finance et consultation compris).
const lecture = { roles: ROLES_LECTURE };

const routes: RouteRecordRaw[] = [
    { path: '/', redirect: '/connexion' },
    { path: '/login', redirect: '/connexion' },
    { path: '/connexion', component: () => import('./vues/auth/Connexion.vue'), meta: { publique: true, invite: true, titre: 'Connexion' } },
    { path: '/mot-de-passe-oublie', component: () => import('./vues/auth/MotDePasseOublie.vue'), meta: { publique: true, invite: true, titre: 'Mot de passe oublié' } },
    { path: '/admission', redirect: '/connexion' },
    { path: '/admission/:pathMatch(.*)*', redirect: '/connexion' },
    { path: '/acces-refuse', component: () => import('./vues/AccesRefuse.vue'), meta: { titre: 'Accès refusé' } },
    { path: '/tableau-de-bord', redirect: () => accueil() },
    { path: '/dashboard', redirect: () => accueil() },

    { path: '/admin/tableau-de-bord', component: () => import('./vues/admin/TableauDeBord.vue'), meta: { ...vision, titre: 'Tableau de bord' } },
    { path: '/candidatures', redirect: '/admin/tableau-de-bord' },
    { path: '/candidatures/:pathMatch(.*)*', redirect: '/admin/tableau-de-bord' },
    { path: '/etudiants', component: () => import('./vues/etudiants/ListeEtudiants.vue'), meta: { ...lecture, titre: 'Étudiants' } },
    { path: '/etudiants/nouveau', component: () => import('./vues/etudiants/NouvelEtudiant.vue'), meta: { ...admin, titre: 'Nouvel étudiant' } },
    { path: '/etudiants/:id', component: () => import('./vues/etudiants/FicheEtudiant.vue'), props: true, meta: { ...lecture, titre: 'Étudiant' } },
    { path: '/etudiants/:id/modifier', component: () => import('./vues/etudiants/ModifierEtudiant.vue'), props: true, meta: { ...admin, titre: 'Modifier l’étudiant' } },
    { path: '/etudiants/:id/documents', component: () => import('./vues/etudiants/DocumentsEtudiant.vue'), props: true, meta: { ...vision, titre: 'Dossier documentaire' } },
    { path: '/etudiants/:id/inscriptions/nouvelle', component: () => import('./vues/etudiants/EditionInscription.vue'), props: (r) => ({ etudiantId: r.params.id }), meta: { ...admin, titre: 'Nouvelle inscription' } },
    { path: '/inscriptions/:id/modifier', component: () => import('./vues/etudiants/EditionInscription.vue'), props: (r) => ({ inscriptionId: r.params.id }), meta: { ...admin, titre: 'Modifier l’inscription' } },
    { path: '/formations', component: () => import('./vues/Formations.vue'), meta: { ...vision, titre: 'Diplômes & UE' } },
    { path: '/examens', component: () => import('./vues/examens/ListeExamens.vue'), meta: { ...vision, titre: 'Examens' } },
    { path: '/examens/importer-calendrier', component: () => import('./vues/examens/ImporterCalendrierIntec.vue'), meta: { ...admin, titre: 'Importer le calendrier INTEC' } },
    { path: '/examens/nouveau', component: () => import('./vues/examens/NouvelExamen.vue'), meta: { ...admin, titre: 'Suivi local de l’épreuve INTEC' } },
    { path: '/examens/:id', component: () => import('./vues/examens/FicheExamen.vue'), props: true, meta: { ...vision, titre: 'Examen' } },
    { path: '/enseignants', redirect: '/admin/tableau-de-bord' },
    { path: '/enseignants/:pathMatch(.*)*', redirect: '/admin/tableau-de-bord' },
    { path: '/comptes', component: () => import('./vues/Comptes.vue'), meta: { ...vision, titre: 'Comptes & accès' } },
    { path: '/communications', component: () => import('./vues/Communications.vue'), meta: { ...vision, titre: 'Communications' } },
    { path: '/excel', component: () => import('./vues/Excel.vue'), meta: { ...vision, titre: 'Imports & exports' } },
    { path: '/gestion', component: () => import('./vues/admin/CentreGestion.vue'), meta: { ...vision, titre: 'Centre de gestion' } },
    { path: '/convention-intec', component: () => import('./vues/admin/ConventionIntec.vue'), meta: { ...vision, titre: 'Convention INTEC' } },
    { path: '/audit', component: () => import('./vues/Audit.vue'), meta: { ...vision, titre: 'Journal d’audit' } },
    { path: '/sauvegardes', component: () => import('./vues/Sauvegardes.vue'), meta: { roles: ['super_admin'], titre: 'Sauvegardes' } },
    { path: '/finances', component: () => import('./vues/Finances.vue'), meta: { ...lecture, titre: 'Finances' } },
    { path: '/rappels', component: () => import('./vues/Rappels.vue'), meta: { ...lecture, titre: 'Rappels de paiement' } },
    { path: '/alertes', component: () => import('./vues/Alertes.vue'), meta: { titre: 'Alertes' } },
    { path: '/portail/:pathMatch(.*)*', redirect: '/acces-refuse' },
    { path: '/:chemin(.*)*', component: () => import('./vues/Introuvable.vue'), meta: { publique: true, titre: 'Page introuvable' } },
];

export const router = createRouter({
    history: createWebHistory(),
    routes,
    scrollBehavior: (_vers, _depuis, position) => position ?? { top: 0 },
});

router.beforeEach(async (vers) => {
    await sessionPrete();
    const connecte = !!session.uid;
    if (vers.meta.invite && connecte && session.role) return accueil();
    if (vers.path === '/examens/nouveau' && vers.query.source !== 'intec') return '/examens';
    if (vers.meta.publique) return true;
    if (!connecte) return { path: '/connexion', query: vers.fullPath !== '/' ? { redirection: vers.fullPath } : {} };
    if (vers.meta.roles && !aRole(...vers.meta.roles)) return vers.path === '/acces-refuse' ? true : '/acces-refuse';
    return true;
});

// Après un déploiement, un onglet resté ouvert réclame les anciens fichiers des pages, qui n'existent plus :
// le serveur renvoie alors index.html et la navigation échouait sans rien afficher (clic « sans effet »).
// On recharge l'application directement sur la page demandée, une seule fois par minute pour éviter une boucle.
const ERREUR_CHARGEMENT = /dynamically imported module|Importing a module script failed|Unable to preload|Failed to fetch/i;
const CLE_RECHARGEMENT = 'insec.rechargementApresDeploiement';

router.onError((erreur, vers) => {
    if (!ERREUR_CHARGEMENT.test(String((erreur as Error | undefined)?.message ?? erreur))) return;
    try {
        if (Date.now() - Number(sessionStorage.getItem(CLE_RECHARGEMENT) ?? 0) < 60_000) return;
        sessionStorage.setItem(CLE_RECHARGEMENT, String(Date.now()));
    } catch {
        // Stockage indisponible : on recharge quand même (le cas d'une boucle reste théorique).
    }
    window.location.assign(vers.fullPath);
});

router.afterEach((vers) => {
    apresNavigation();
    document.title = vers.meta.titre ? `${vers.meta.titre} · INSEC` : 'INSEC Dashboard';
});
