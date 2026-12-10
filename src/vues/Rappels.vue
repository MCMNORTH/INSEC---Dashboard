<script setup lang="ts">
import { anneeCloturee, ROLES_FINANCE, soldeRestant } from '@shared/domaine';
import { collection, orderBy, query } from 'firebase/firestore';
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { appeler, messageErreur } from '../api';
import Chargement from '../composants/Chargement.vue';
import { confirmer } from '../dialogue';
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

// --- Nouveau rappel ---
const formulaire = reactive({ etudiantId: '', inscriptionId: '', dateRappel: '', note: '' });
const recherche = ref('');
const envoi = ref(false);
const etudiantsFiltres = computed(() => {
    const t = recherche.value.trim().toLowerCase();
    return etudiants.value.filter((e) => !t || `${e.prenom} ${e.nom} ${e.email ?? ''}`.toLowerCase().includes(t)).slice(0, 200);
});
const inscriptionsEtudiant = computed(() =>
    inscriptions.value.filter((i) => i.etudiantId === formulaire.etudiantId && i.statut !== 'annulée').sort((a, b) => b.anneeId.localeCompare(a.anneeId)));
watch(() => formulaire.etudiantId, () => {
    const ouvertes = inscriptionsEtudiant.value.filter((i) => !anneeCloturee(i.anneeId));
    formulaire.inscriptionId = ouvertes[0]?.id ?? '';
});
// Pré-remplissage depuis Finances (« Programmer un rappel »).
watch([etudiants, inscriptions], () => {
    const e = route.query.etudiant;
    if (typeof e === 'string' && !formulaire.etudiantId && etudiants.value.some((x) => x.id === e)) {
        formulaire.etudiantId = e;
        const i = route.query.inscription;
        setTimeout(() => { if (typeof i === 'string') formulaire.inscriptionId = i; });
    }
}, { immediate: true });

/** Raccourci : 1er du mois suivant (ou du mois choisi s'il est encore à venir). */
function premierDuMois(mois: number) {
    const [a, m] = jour.split('-').map(Number);
    const annee = mois >= m ? a : a + 1;
    formulaire.dateRappel = `${annee}-${String(mois).padStart(2, '0')}-01`;
}
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

async function executer<T extends { message?: string }>(action: () => Promise<T>): Promise<T | null> {
    envoi.value = true;
    try {
        const resultat = await action();
        notifier(resultat.message ?? 'Enregistré.');
        return resultat;
    } catch (e) {
        notifier(messageErreur(e), { type: 'erreur' });
        return null;
    } finally {
        envoi.value = false;
    }
}

async function creer() {
    const ok = await executer(() => appeler('creerRappel', {
        etudiantId: formulaire.etudiantId || null, inscriptionId: formulaire.etudiantId ? formulaire.inscriptionId || null : null,
        dateRappel: formulaire.dateRappel, note: formulaire.note,
    }));
    if (ok) Object.assign(formulaire, { etudiantId: '', inscriptionId: '', dateRappel: '', note: '' });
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
    const envoye = await executer(() => appeler('relancerPaiement', { inscriptionId: i.id }));
    if (envoye) await executer(() => appeler('modifierRappel', { id: r.id, statut: 'Fait' }));
}
const marquerFait = (r: Rappel) => executer(() => appeler('modifierRappel', { id: r.id, statut: 'Fait' }));
async function annuler(r: Rappel) {
    const ok = await confirmer({ titre: 'Annuler ce rappel ?', message: 'Il ne sera plus signalé.', details: { Pour: libelle(r), Prévu: date(r.dateRappel) }, libelle: 'Annuler le rappel', ton: 'danger' });
    if (ok) await executer(() => appeler('modifierRappel', { id: r.id, statut: 'Annulé' }));
}
const reporter = (r: Rappel, dateRappel: string) => dateRappel && executer(() => appeler('modifierRappel', { id: r.id, dateRappel, statut: 'À faire' }));
</script>

<template>
    <div class="mx-auto max-w-5xl">
        <header class="en-tete-page">
            <div>
                <p class="surtitre">Finances</p>
                <h1 class="titre-page mt-1.5">Rappels de paiement</h1>
                <p class="sous-titre">
                    Notez ici qui relancer et quand. Le jour venu, le rappel apparaît en haut de cette page, dans les alertes et sur le tableau de bord,
                    et vous recevez un e-mail. Rien n’est envoyé à l’étudiant sans votre clic.
                </p>
            </div>
        </header>

        <Chargement :chargement="chargement" :erreur="erreur">
            <!-- Rappels arrivés à échéance -->
            <section class="carte mb-6 overflow-hidden">
                <h2 class="flex items-center gap-2 border-b border-gray-100 px-5 py-4 text-sm font-semibold text-gray-900 sm:px-6">
                    <i class="fa-solid fa-bell text-amber-500"></i> À envoyer maintenant
                    <span v-if="dus.length" class="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{{ dus.length }}</span>
                </h2>
                <ul v-if="dus.length" class="divide-y divide-gray-100">
                    <li v-for="r in dus" :key="r.id" class="flex flex-wrap items-start gap-4 bg-amber-50/40 px-5 py-4 sm:px-6">
                        <div class="min-w-0 flex-1">
                            <p class="font-semibold text-gray-900">{{ libelle(r) }}</p>
                            <p class="mt-0.5 text-sm text-gray-600">
                                Prévu le {{ date(r.dateRappel) }}
                                <template v-if="inscription(r.inscriptionId)"> · {{ inscription(r.inscriptionId)!.formationId }} {{ inscription(r.inscriptionId)!.anneeId }} · reste {{ montant(soldeRestant(inscription(r.inscriptionId)!)) }} MRU</template>
                            </p>
                            <p v-if="r.note" class="mt-1 text-sm text-gray-500 italic">« {{ r.note }} »</p>
                        </div>
                        <div v-if="peutModifier" class="flex flex-wrap gap-2">
                            <button v-if="r.inscriptionId" class="bouton-principal min-h-9 px-3 py-1.5 text-xs" :disabled="envoi" @click="envoyer(r)"><i class="fa-regular fa-envelope text-[11px]"></i> Envoyer le rappel</button>
                            <RouterLink v-else :to="lienFinances(r)" class="bouton-principal min-h-9 px-3 py-1.5 text-xs"><i class="fa-solid fa-coins text-[11px]"></i> Ouvrir les finances</RouterLink>
                            <button class="bouton-secondaire min-h-9 px-3 py-1.5 text-xs" :disabled="envoi" @click="marquerFait(r)"><i class="fa-solid fa-check text-[11px]"></i> Fait</button>
                            <label class="bouton-fantome min-h-9 cursor-pointer px-3 py-1.5 text-xs" title="Reporter à une autre date">
                                <i class="fa-regular fa-calendar text-[11px]"></i> Reporter
                                <input type="date" class="sr-only" :min="jour" @change="reporter(r, ($event.target as HTMLInputElement).value)" />
                            </label>
                        </div>
                    </li>
                </ul>
                <p v-else class="px-5 py-6 text-sm text-gray-500 sm:px-6"><i class="fa-regular fa-circle-check mr-1 text-emerald-500"></i> Aucun rappel à envoyer aujourd’hui.</p>
            </section>

            <div class="grid gap-6 lg:grid-cols-5">
                <!-- Programmer un rappel -->
                <section v-if="peutModifier" class="carte p-5 sm:p-6 lg:col-span-2">
                    <h2 class="text-sm font-semibold text-gray-900"><i class="fa-regular fa-calendar-plus mr-1.5 text-insec-600"></i> Programmer un rappel</h2>
                    <form class="mt-4 space-y-4" @submit.prevent="creer">
                        <label class="etiquette">Rechercher un étudiant
                            <input v-model="recherche" type="search" placeholder="Nom, prénom ou e-mail" class="champ mt-1.5" />
                        </label>
                        <label class="etiquette">Étudiant
                            <select v-model="formulaire.etudiantId" class="champ mt-1.5">
                                <option value="">Tous les étudiants (rappel général)</option>
                                <option v-for="e in etudiantsFiltres" :key="e.id" :value="e.id">{{ nomComplet(e) }}</option>
                            </select>
                        </label>
                        <label v-if="formulaire.etudiantId" class="etiquette">Inscription concernée
                            <select v-model="formulaire.inscriptionId" class="champ mt-1.5">
                                <option value="">— Aucune en particulier —</option>
                                <option v-for="i in inscriptionsEtudiant" :key="i.id" :value="i.id">{{ i.formationId }} {{ i.anneeId }} · reste {{ montant(soldeRestant(i)) }} MRU</option>
                            </select>
                        </label>
                        <div>
                            <label class="etiquette">Date du rappel
                                <input v-model="formulaire.dateRappel" type="date" :min="jour" class="champ mt-1.5" required />
                            </label>
                            <div class="mt-2 flex flex-wrap gap-1.5">
                                <button v-for="m in [1, 2, 3]" :key="m" type="button" class="bouton-fantome min-h-7 px-2 py-0.5 text-xs" @click="premierDuMois(m)">1er {{ MOIS[m - 1] }}</button>
                            </div>
                        </div>
                        <label class="etiquette">Note <span class="text-gray-400">(facultatif)</span>
                            <textarea v-model="formulaire.note" rows="2" maxlength="500" class="champ mt-1.5" placeholder="Ex. solde promis pour février"></textarea>
                        </label>
                        <button type="submit" class="bouton-principal w-full" :disabled="envoi || !formulaire.dateRappel"><i class="fa-regular fa-bell text-xs"></i> Programmer le rappel</button>
                    </form>
                </section>

                <!-- Rappels à venir -->
                <section :class="['carte overflow-hidden', peutModifier ? 'lg:col-span-3' : 'lg:col-span-5']">
                    <h2 class="border-b border-gray-100 px-5 py-4 text-sm font-semibold text-gray-900 sm:px-6"><i class="fa-regular fa-clock mr-1.5 text-insec-600"></i> À venir</h2>
                    <ul v-if="aVenir.length" class="divide-y divide-gray-100">
                        <li v-for="r in aVenir" :key="r.id" class="flex flex-wrap items-start gap-3 px-5 py-3.5 sm:px-6">
                            <div class="w-24 shrink-0 text-sm">
                                <p class="font-semibold text-gray-900">{{ date(r.dateRappel) }}</p>
                                <p class="text-xs text-gray-400">dans {{ joursRestants(r.dateRappel) }} j</p>
                            </div>
                            <div class="min-w-0 flex-1">
                                <p class="text-sm font-medium text-gray-900">{{ libelle(r) }}</p>
                                <p v-if="inscription(r.inscriptionId)" class="text-xs text-gray-500">{{ inscription(r.inscriptionId)!.formationId }} {{ inscription(r.inscriptionId)!.anneeId }}</p>
                                <p v-if="r.note" class="mt-0.5 text-xs text-gray-500 italic">« {{ r.note }} »</p>
                            </div>
                            <button v-if="peutModifier" class="bouton-fantome min-h-8 px-2.5 py-1 text-xs" :disabled="envoi" @click="annuler(r)"><i class="fa-solid fa-xmark text-[11px]"></i> Annuler</button>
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
                            {{ r.statut }}<template v-if="r.faitLe"> le {{ date(r.faitLe) }}</template>
                        </span>
                    </li>
                </ul>
            </section>
        </Chargement>
    </div>
</template>
