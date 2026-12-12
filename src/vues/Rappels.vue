<script setup lang="ts">
import { anneeCloturee, correspondRecherche, ROLES_FINANCE, soldeRestant } from '@shared/domaine';
import { collection, orderBy, query } from 'firebase/firestore';
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { appeler, messageErreur } from '../api';
import Chargement from '../composants/Chargement.vue';
import { confirmer } from '../dialogue';
import { synchroniserAlertes } from '../composants/alertesNonLues';
import { useRequete } from '../donnees';
import { db } from '../firebase';
import { aujourdhui, date, montant, nomComplet } from '../format';
import { notifier } from '../notifications';
import { aRole } from '../session';
import type { Etudiant, Inscription, Rappel } from '../types';

// Rappels de paiement programmés : le jour venu, ils apparaissent ici, dans les alertes et sur le tableau de bord ;
// l'auteur reçoit aussi un e-mail. Rien ne part vers l'étudiant sans un clic sur « Envoyer le rappel ».

const route = useRoute();
const peutModifier = computed(() => aRole(...ROLES_FINANCE));
const { donnees: rappels, chargement, erreur } = useRequete<Rappel>(() => query(collection(db, 'rappels'), orderBy('dateRappel')));
const { donnees: etudiants } = useRequete<Etudiant>(() => query(collection(db, 'etudiants'), orderBy('nom')));
const { donnees: inscriptions } = useRequete<Inscription>(() => collection(db, 'inscriptions'));

const jour = aujourdhui();
const aFaire = computed(() => rappels.value.filter((r) => r.statut === 'À faire'));
const dus = computed(() => aFaire.value.filter((r) => r.dateRappel <= jour));
const aVenir = computed(() => aFaire.value.filter((r) => r.dateRappel > jour));
const termines = computed(() => rappels.value.filter((r) => r.statut !== 'À faire').reverse().slice(0, 30));

const inscription = (id: string | null) => (id ? inscriptions.value.find((i) => i.id === id) ?? null : null);
const etudiant = (id: string | null) => (id ? etudiants.value.find((e) => e.id === id) ?? null : null);
const libelle = (r: Rappel) => r.etudiantNom ?? (r.etudiantId ? nomComplet(etudiant(r.etudiantId)) : 'Tous les étudiants ayant un reste à payer');
const lienFinances = (r: Rappel) =>
    r.etudiantId ? { path: '/finances', query: { etudiant: r.etudiantId, ...(r.inscriptionId ? { inscription: r.inscriptionId } : {}) } } : { path: '/finances' };
const joursRestants = (iso: string) => Math.round((Date.parse(iso) - Date.parse(jour)) / 86_400_000);
const dansCombien = (iso: string) => {
    const n = joursRestants(iso);
    return n === 1 ? 'demain' : n < 60 ? `dans ${n} jours` : `dans ${Math.round(n / 30)} mois`;
};
const dateLongue = (iso: string) =>
    new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

// --- Inscriptions et solde par étudiant (pour la recherche) ---
const inscriptionsParEtudiant = computed(() => {
    const parEtudiant = new Map<string, Inscription[]>();
    for (const i of inscriptions.value) {
        if (i.statut === 'annulée') continue;
        parEtudiant.set(i.etudiantId, [...(parEtudiant.get(i.etudiantId) ?? []), i]);
    }
    for (const liste of parEtudiant.values()) liste.sort((a, b) => b.anneeId.localeCompare(a.anneeId));
    return parEtudiant;
});
const resteEtudiant = (id: string) =>
    (inscriptionsParEtudiant.value.get(id) ?? []).filter((i) => !anneeCloturee(i.anneeId)).reduce((t, i) => t + Math.max(0, soldeRestant(i)), 0);
const dossierRecent = (id: string) => inscriptionsParEtudiant.value.get(id)?.[0] ?? null;

// --- Nouveau rappel ---
const pour = ref<'etudiant' | 'tous'>('etudiant');
const formulaire = reactive({ etudiantId: '', inscriptionId: '', dateRappel: '', note: '' });
const recherche = ref('');
const listeOuverte = ref(false);
const surligne = ref(0);
const champRecherche = ref<HTMLInputElement | null>(null);
const envoi = ref(false);
const creation = ref(false);
/** Rappel en cours d'envoi (indicateur sur sa ligne). */
const enCours = ref<string | null>(null);
const dernierCree = ref<string | null>(null);

const resultats = computed(() => {
    const terme = recherche.value.trim();
    return etudiants.value
        .filter((e) => correspondRecherche(terme, [e.prenom, e.nom, e.email, ...(inscriptionsParEtudiant.value.get(e.id) ?? []).map((i) => i.numeroIntec)]))
        // Sans recherche : d'abord ceux qui ont un reste à payer, le plus élevé en premier.
        .map((e) => ({ etudiant: e, reste: resteEtudiant(e.id), dossier: dossierRecent(e.id) }))
        .sort((a, b) => (terme ? 0 : b.reste - a.reste) || a.etudiant.nom.localeCompare(b.etudiant.nom, 'fr'))
        .slice(0, 8);
});
watch(recherche, () => { surligne.value = 0; listeOuverte.value = true; });

const etudiantChoisi = computed(() => etudiant(formulaire.etudiantId));
const inscriptionsEtudiant = computed(() => inscriptionsParEtudiant.value.get(formulaire.etudiantId) ?? []);

function choisir(e: Etudiant) {
    formulaire.etudiantId = e.id;
    const ouvertes = inscriptionsEtudiant.value.filter((i) => !anneeCloturee(i.anneeId));
    formulaire.inscriptionId = (ouvertes.find((i) => soldeRestant(i) > 0) ?? ouvertes[0])?.id ?? '';
    recherche.value = '';
    listeOuverte.value = false;
}
async function changerEtudiant() {
    formulaire.etudiantId = '';
    formulaire.inscriptionId = '';
    await nextTick();
    champRecherche.value?.focus();
    listeOuverte.value = true;
}
function clavier(evenement: KeyboardEvent) {
    const n = resultats.value.length;
    if (evenement.key === 'ArrowDown') { evenement.preventDefault(); listeOuverte.value = true; surligne.value = n ? (surligne.value + 1) % n : 0; }
    else if (evenement.key === 'ArrowUp') { evenement.preventDefault(); surligne.value = n ? (surligne.value - 1 + n) % n : 0; }
    else if (evenement.key === 'Enter' && listeOuverte.value && resultats.value[surligne.value]) { evenement.preventDefault(); choisir(resultats.value[surligne.value].etudiant); }
    else if (evenement.key === 'Escape') listeOuverte.value = false;
}
// Le clic sur un résultat doit passer avant la fermeture de la liste.
const fermerListe = () => setTimeout(() => (listeOuverte.value = false), 150);

// Pré-remplissage depuis Finances ou la fiche étudiant (« Programmer un rappel »).
watch([etudiants, inscriptions], () => {
    const e = route.query.etudiant;
    if (typeof e !== 'string' || formulaire.etudiantId) return;
    const trouve = etudiant(e);
    if (!trouve || !inscriptions.value.length) return;
    choisir(trouve);
    const i = route.query.inscription;
    if (typeof i === 'string' && inscriptionsEtudiant.value.some((x) => x.id === i)) formulaire.inscriptionId = i;
}, { immediate: true });

/** Dates rapides : le 1er des trois prochains mois, avec l'année. */
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const datesRapides = computed(() => {
    const [a, m] = jour.split('-').map(Number);
    return [1, 2, 3].map((decalage) => {
        const mois = ((m - 1 + decalage) % 12) + 1;
        const annee = a + Math.floor((m - 1 + decalage) / 12);
        return { valeur: `${annee}-${String(mois).padStart(2, '0')}-01`, libelle: `1er ${MOIS[mois - 1]} ${annee}` };
    });
});

const pret = computed(() => !!formulaire.dateRappel && formulaire.dateRappel >= jour && (pour.value === 'tous' || !!formulaire.etudiantId));
const consigne = computed(() =>
    pour.value === 'etudiant' && !formulaire.etudiantId ? 'Choisissez un étudiant.'
        : !formulaire.dateRappel ? 'Choisissez la date du rappel.'
            : formulaire.dateRappel < jour ? 'La date doit être aujourd’hui ou plus tard.' : '');

async function executer<T extends { message?: string }>(action: () => Promise<T>): Promise<T | null> {
    envoi.value = true;
    try {
        const resultat = await action();
        notifier(resultat.message ?? 'Enregistré.');
        // La cloche et le centre d'alertes reflètent tout de suite le nouvel état des rappels.
        void synchroniserAlertes();
        return resultat;
    } catch (e) {
        notifier(messageErreur(e), { type: 'erreur' });
        return null;
    } finally {
        envoi.value = false;
    }
}

async function creer() {
    if (!pret.value) return;
    const tous = pour.value === 'tous';
    creation.value = true;
    const cree = await executer(() => appeler<{ id: string; message: string }>('creerRappel', {
        etudiantId: tous ? null : formulaire.etudiantId,
        inscriptionId: tous ? null : formulaire.inscriptionId || null,
        dateRappel: formulaire.dateRappel, note: formulaire.note,
    })).finally(() => (creation.value = false));
    if (!cree) return;
    dernierCree.value = cree.id;
    Object.assign(formulaire, { etudiantId: '', inscriptionId: '', dateRappel: '', note: '' });
    pour.value = 'etudiant';
}

/** Envoie la relance à l'étudiant (si une inscription est liée), puis classe le rappel comme fait. */
async function envoyer(r: Rappel) {
    const i = inscription(r.inscriptionId);
    if (!i) return marquerFait(r);
    const e = etudiant(r.etudiantId);
    const valide = await confirmer({
        titre: 'Envoyer le rappel de paiement ?',
        message: 'L’étudiant recevra par e-mail ce qu’il a déjà payé et ce qu’il lui reste à payer. Le rappel sera ensuite classé comme fait.',
        details: { Étudiant: libelle(r), 'E-mail': e?.email ?? '—', Dossier: `${i.formationId} ${i.anneeId}`, 'Reste à payer': `${montant(soldeRestant(i))} MRU` },
        libelle: 'Envoyer le rappel',
        ton: 'envoi',
    });
    if (!valide) return;
    enCours.value = r.id;
    await executer(() => appeler('relancerPaiement', { inscriptionId: i.id, rappelId: r.id })).finally(() => (enCours.value = null));
}
const marquerFait = (r: Rappel) => executer(() => appeler('modifierRappel', { id: r.id, statut: 'Fait' }));
async function annuler(r: Rappel) {
    const ok = await confirmer({ titre: 'Annuler ce rappel ?', message: 'Il ne sera plus signalé.', details: { Pour: libelle(r), Prévu: date(r.dateRappel) }, libelle: 'Annuler le rappel', ton: 'danger' });
    if (ok) await executer(() => appeler('modifierRappel', { id: r.id, statut: 'Annulé' }));
}
const reporter = (r: Rappel, dateRappel: string) => dateRappel && executer(() => appeler('modifierRappel', { id: r.id, dateRappel, statut: 'À faire' }));
</script>

<template>
    <div class="mx-auto max-w-6xl">
        <header class="en-tete-page">
            <div>
                <p class="surtitre">Finances</p>
                <h1 class="titre-page mt-1.5">Rappels de paiement</h1>
                <p class="sous-titre">
                    Notez qui relancer et quand. Le jour venu, à 8 h, vous recevez un e-mail et le rappel apparaît en haut de cette page,
                    dans les alertes et sur le tableau de bord. Rien n’est envoyé à l’étudiant sans votre clic.
                </p>
            </div>
        </header>

        <Chargement :chargement="chargement" :erreur="erreur">
            <!-- Rappels arrivés à échéance -->
            <section :class="['carte mb-6 overflow-hidden', dus.length && 'ring-2 ring-amber-400/60']">
                <h2 class="flex items-center gap-2 border-b border-gray-100 px-5 py-4 text-sm font-semibold text-gray-900 sm:px-6">
                    <i class="fa-solid fa-bell text-amber-500"></i> À envoyer maintenant
                    <span v-if="dus.length" class="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{{ dus.length }}</span>
                </h2>
                <ul v-if="dus.length" class="divide-y divide-gray-100">
                    <li v-for="r in dus" :key="r.id" class="flex flex-wrap items-start gap-4 px-5 py-4 sm:px-6">
                        <div class="min-w-0 flex-1">
                            <p class="font-semibold text-gray-900">{{ libelle(r) }}</p>
                            <p class="mt-0.5 text-sm text-gray-600">
                                Prévu le {{ date(r.dateRappel) }}
                                <template v-if="inscription(r.inscriptionId)"> · {{ inscription(r.inscriptionId)!.formationId }} {{ inscription(r.inscriptionId)!.anneeId }} · reste <strong>{{ montant(soldeRestant(inscription(r.inscriptionId)!)) }} MRU</strong></template>
                            </p>
                            <p v-if="r.note" class="mt-1 text-sm text-gray-500 italic">« {{ r.note }} »</p>
                        </div>
                        <div v-if="peutModifier" class="flex flex-wrap gap-2">
                            <button v-if="r.inscriptionId" class="bouton-principal min-h-9 px-3 py-1.5 text-xs" :disabled="envoi" @click="envoyer(r)">
                                <i :class="['text-[11px]', enCours === r.id ? 'fa-solid fa-circle-notch fa-spin' : 'fa-regular fa-envelope']"></i> {{ enCours === r.id ? 'Envoi…' : 'Envoyer le rappel' }}
                            </button>
                            <RouterLink v-else :to="lienFinances(r)" class="bouton-principal min-h-9 px-3 py-1.5 text-xs"><i class="fa-solid fa-coins text-[11px]"></i> Ouvrir les finances</RouterLink>
                            <button class="bouton-secondaire min-h-9 px-3 py-1.5 text-xs" :disabled="envoi" @click="marquerFait(r)"><i class="fa-solid fa-check text-[11px]"></i> Fait</button>
                            <label class="bouton-fantome relative min-h-9 cursor-pointer px-3 py-1.5 text-xs" title="Reporter à une autre date">
                                <i class="fa-regular fa-calendar text-[11px]"></i> Reporter
                                <input type="date" class="absolute inset-0 cursor-pointer opacity-0" :min="jour" aria-label="Nouvelle date du rappel" @change="reporter(r, ($event.target as HTMLInputElement).value)" />
                            </label>
                        </div>
                    </li>
                </ul>
                <p v-else class="px-5 py-5 text-sm text-gray-500 sm:px-6"><i class="fa-regular fa-circle-check mr-1 text-emerald-500"></i> Aucun rappel à envoyer aujourd’hui.</p>
            </section>

            <div class="grid gap-6 lg:grid-cols-2">
                <!-- Programmer un rappel -->
                <section v-if="peutModifier" class="carte p-5 sm:p-6">
                    <h2 class="text-sm font-semibold text-gray-900"><i class="fa-regular fa-calendar-plus mr-1.5 text-insec-600"></i> Programmer un rappel</h2>
                    <form class="mt-4 space-y-5" @submit.prevent="creer">
                        <!-- 1. Pour qui ? -->
                        <fieldset>
                            <legend class="etiquette">Pour qui ?</legend>
                            <div class="mt-1.5 grid grid-cols-2 gap-1 rounded-xl bg-gray-100 p-1 text-sm" role="radiogroup">
                                <button
                                    v-for="choix in [{ v: 'etudiant', l: 'Un étudiant', i: 'fa-user' }, { v: 'tous', l: 'Tous les étudiants', i: 'fa-users' }] as const"
                                    :key="choix.v"
                                    type="button"
                                    role="radio"
                                    :aria-checked="pour === choix.v"
                                    :class="['rounded-lg px-3 py-2 font-medium transition', pour === choix.v ? 'bg-surface text-gray-900 shadow-sm ring-1 ring-gray-200' : 'text-gray-500 hover:text-gray-800']"
                                    @click="pour = choix.v"
                                ><i :class="['fa-solid mr-1.5 text-xs', choix.i]"></i>{{ choix.l }}</button>
                            </div>
                        </fieldset>

                        <div v-if="pour === 'etudiant'">
                            <!-- Étudiant choisi -->
                            <div v-if="etudiantChoisi" class="rounded-xl border border-insec-200 bg-insec-50/50 p-3">
                                <div class="flex items-center gap-3">
                                    <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-insec-600 text-xs font-semibold text-white">{{ (etudiantChoisi.prenom?.[0] ?? '') + (etudiantChoisi.nom?.[0] ?? '') }}</span>
                                    <div class="min-w-0 flex-1">
                                        <p class="font-semibold text-gray-900">{{ nomComplet(etudiantChoisi) }}</p>
                                        <p class="truncate text-xs text-gray-500">{{ etudiantChoisi.email ?? 'Sans e-mail' }}</p>
                                    </div>
                                    <button type="button" class="bouton-fantome min-h-8 px-2.5 py-1 text-xs" @click="changerEtudiant">Changer</button>
                                </div>
                                <label v-if="inscriptionsEtudiant.length > 1" class="etiquette mt-3 block">Inscription concernée
                                    <select v-model="formulaire.inscriptionId" class="champ mt-1.5">
                                        <option v-for="i in inscriptionsEtudiant" :key="i.id" :value="i.id">{{ i.formationId }} {{ i.anneeId }} · reste {{ montant(soldeRestant(i)) }} MRU</option>
                                    </select>
                                </label>
                                <p v-else-if="inscription(formulaire.inscriptionId)" class="mt-2.5 text-xs text-gray-600">
                                    {{ inscription(formulaire.inscriptionId)!.formationId }} {{ inscription(formulaire.inscriptionId)!.anneeId }} ·
                                    reste à payer <strong :class="soldeRestant(inscription(formulaire.inscriptionId)!) > 0 ? 'text-red-600' : 'text-emerald-600'">{{ montant(soldeRestant(inscription(formulaire.inscriptionId)!)) }} MRU</strong>
                                </p>
                                <p v-else class="mt-2.5 text-xs text-amber-700"><i class="fa-solid fa-triangle-exclamation mr-1"></i>Aucune inscription en cours : le rappel servira de pense-bête.</p>
                            </div>

                            <!-- Recherche -->
                            <div v-else class="relative">
                                <label class="etiquette" for="recherche-etudiant">Étudiant</label>
                                <div class="relative mt-1.5">
                                    <i class="fa-solid fa-magnifying-glass pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-xs text-gray-400"></i>
                                    <input
                                        id="recherche-etudiant"
                                        ref="champRecherche"
                                        v-model="recherche"
                                        type="text"
                                        autocomplete="off"
                                        placeholder="Tapez un nom, un e-mail ou un N° INTEC"
                                        class="champ pl-9"
                                        role="combobox"
                                        :aria-expanded="listeOuverte"
                                        aria-controls="resultats-etudiants"
                                        @focus="listeOuverte = true"
                                        @blur="fermerListe"
                                        @keydown="clavier"
                                    />
                                </div>
                                <ul
                                    v-if="listeOuverte"
                                    id="resultats-etudiants"
                                    role="listbox"
                                    class="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-xl border border-gray-200 bg-surface py-1 shadow-flottant"
                                >
                                    <li v-if="!recherche.trim() && resultats.length" class="px-3 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-gray-400 uppercase">Reste à payer le plus élevé</li>
                                    <li
                                        v-for="(r, n) in resultats"
                                        :key="r.etudiant.id"
                                        role="option"
                                        :aria-selected="n === surligne"
                                        :class="['flex cursor-pointer items-center gap-3 px-3 py-2', n === surligne ? 'bg-insec-50' : 'hover:bg-gray-50']"
                                        @mousedown.prevent="choisir(r.etudiant)"
                                        @mouseenter="surligne = n"
                                    >
                                        <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-[11px] font-semibold text-gray-600">{{ (r.etudiant.prenom?.[0] ?? '') + (r.etudiant.nom?.[0] ?? '') }}</span>
                                        <span class="min-w-0 flex-1">
                                            <span class="block text-sm leading-5 font-medium text-gray-900">{{ nomComplet(r.etudiant) }}</span>
                                            <span class="block truncate text-xs text-gray-500">{{ r.dossier ? `${r.dossier.formationId} ${r.dossier.anneeId}` : 'Sans inscription' }}<template v-if="r.etudiant.email"> · {{ r.etudiant.email }}</template></span>
                                        </span>
                                        <span :class="['shrink-0 text-xs font-semibold tabular-nums', r.reste > 0 ? 'text-red-600' : 'text-emerald-600']">{{ r.reste > 0 ? `${montant(r.reste)} MRU` : 'À jour' }}</span>
                                    </li>
                                    <li v-if="!resultats.length" class="px-3 py-3 text-sm text-gray-500">Aucun étudiant ne correspond à « {{ recherche }} ».</li>
                                </ul>
                            </div>
                        </div>
                        <p v-else class="rounded-xl bg-gray-50 p-3 text-xs leading-5 text-gray-600">
                            <i class="fa-solid fa-circle-info mr-1 text-insec-600"></i>Rappel général : le jour venu, vous serez invité à relancer les étudiants qui ont un reste à payer (depuis Finances).
                        </p>

                        <!-- 2. Quand ? -->
                        <div>
                            <label class="etiquette" for="date-rappel">Quand ?</label>
                            <div class="mt-1.5 flex flex-wrap gap-1.5">
                                <button
                                    v-for="d in datesRapides"
                                    :key="d.valeur"
                                    type="button"
                                    :class="['rounded-lg border px-2.5 py-1.5 text-xs font-medium transition', formulaire.dateRappel === d.valeur ? 'border-insec-600 bg-insec-50 text-insec-700' : 'border-gray-200 text-gray-600 hover:border-gray-300']"
                                    @click="formulaire.dateRappel = d.valeur"
                                >{{ d.libelle }}</button>
                            </div>
                            <input id="date-rappel" v-model="formulaire.dateRappel" type="date" :min="jour" class="champ mt-2" aria-label="Autre date" />
                            <p v-if="formulaire.dateRappel && formulaire.dateRappel >= jour" class="mt-1.5 text-xs text-gray-500">
                                <i class="fa-regular fa-bell mr-1"></i>Vous serez prévenu le <strong class="text-gray-700">{{ dateLongue(formulaire.dateRappel) }}</strong> à 8 h ({{ dansCombien(formulaire.dateRappel) }}).
                            </p>
                        </div>

                        <label class="etiquette block">Note <span class="text-gray-400">(facultatif)</span>
                            <textarea v-model="formulaire.note" rows="2" maxlength="500" class="champ mt-1.5" placeholder="Ex. solde promis pour février"></textarea>
                        </label>

                        <div>
                            <button type="submit" class="bouton-principal w-full" :disabled="envoi || !pret">
                                <i :class="['fa-solid text-xs', creation ? 'fa-circle-notch fa-spin' : 'fa-bell']"></i> {{ creation ? 'Enregistrement…' : 'Programmer le rappel' }}
                            </button>
                            <p v-if="consigne" class="mt-1.5 text-center text-xs text-gray-400">{{ consigne }}</p>
                        </div>
                    </form>
                </section>

                <!-- Rappels à venir -->
                <section :class="['carte self-start overflow-hidden', !peutModifier && 'lg:col-span-2']">
                    <h2 class="flex items-center gap-2 border-b border-gray-100 px-5 py-4 text-sm font-semibold text-gray-900 sm:px-6">
                        <i class="fa-regular fa-clock text-insec-600"></i> À venir
                        <span v-if="aVenir.length" class="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">{{ aVenir.length }}</span>
                    </h2>
                    <ul v-if="aVenir.length" class="divide-y divide-gray-100">
                        <li v-for="r in aVenir" :key="r.id" :class="['flex flex-wrap items-start gap-3 px-5 py-3.5 transition sm:px-6', r.id === dernierCree && 'bg-emerald-50/60']">
                            <div class="w-28 shrink-0 text-sm">
                                <p class="font-semibold text-gray-900">{{ date(r.dateRappel) }}</p>
                                <p class="text-xs text-gray-400">{{ dansCombien(r.dateRappel) }}</p>
                            </div>
                            <div class="min-w-0 flex-1">
                                <p class="text-sm font-medium text-gray-900">{{ libelle(r) }}</p>
                                <p v-if="inscription(r.inscriptionId)" class="text-xs text-gray-500">
                                    {{ inscription(r.inscriptionId)!.formationId }} {{ inscription(r.inscriptionId)!.anneeId }} · reste {{ montant(soldeRestant(inscription(r.inscriptionId)!)) }} MRU
                                </p>
                                <p v-if="r.note" class="mt-0.5 text-xs text-gray-500 italic">« {{ r.note }} »</p>
                            </div>
                            <div v-if="peutModifier" class="flex gap-1">
                                <label class="bouton-fantome relative min-h-8 cursor-pointer px-2.5 py-1 text-xs" title="Changer la date">
                                    <i class="fa-regular fa-calendar text-[11px]"></i> Date
                                    <input type="date" class="absolute inset-0 cursor-pointer opacity-0" :min="jour" :value="r.dateRappel" aria-label="Changer la date du rappel" @change="reporter(r, ($event.target as HTMLInputElement).value)" />
                                </label>
                                <button class="bouton-fantome min-h-8 px-2.5 py-1 text-xs text-red-600" :disabled="envoi" @click="annuler(r)"><i class="fa-solid fa-xmark text-[11px]"></i> Annuler</button>
                            </div>
                        </li>
                    </ul>
                    <p v-else class="px-5 py-6 text-sm text-gray-500 sm:px-6">Aucun rappel programmé.</p>
                </section>
            </div>

            <section v-if="termines.length" class="carte mt-6 overflow-hidden">
                <h2 class="border-b border-gray-100 px-5 py-4 text-sm font-semibold text-gray-900 sm:px-6">Historique</h2>
                <ul class="divide-y divide-gray-100 text-sm">
                    <li v-for="r in termines" :key="r.id" class="flex flex-wrap items-center gap-3 px-5 py-2.5 text-gray-600 sm:px-6">
                        <span class="w-24 shrink-0">{{ date(r.dateRappel) }}</span>
                        <span class="min-w-0 flex-1">{{ libelle(r) }}</span>
                        <span :class="['rounded-full px-2 py-0.5 text-xs', r.statut === 'Fait' ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500']">
                            {{ r.relanceEnvoyee ? 'Relance envoyée' : r.statut }}<template v-if="r.faitLe"> le {{ date(r.faitLe) }}</template>
                        </span>
                    </li>
                </ul>
            </section>
        </Chargement>
    </div>
</template>
