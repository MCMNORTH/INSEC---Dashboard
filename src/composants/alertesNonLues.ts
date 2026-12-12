import { collection, query, where } from 'firebase/firestore';
import { computed, watch } from 'vue';
import { appeler } from '../api';
import { useRequete } from '../donnees';
import { db } from '../firebase';
import { session } from '../session';

// Recalcule les alertes (rappels arrivés à échéance, retards…) à la connexion, puis au retour sur l'onglet
// au plus toutes les 30 minutes : un onglet resté ouvert la veille affiche les rappels du jour.
const INTERVALLE = 30 * 60 * 1000;
let derniereSynchro = 0;
let pour: string | null = null;

export async function synchroniserAlertes(): Promise<void> {
    if (!session.uid) return;
    derniereSynchro = Date.now();
    pour = session.uid;
    try {
        await appeler('synchroniserAlertes');
    } catch {
        derniereSynchro = 0;
    }
}

if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Date.now() - derniereSynchro > INTERVALLE) void synchroniserAlertes();
    });
}

export function useAlertesNonLues() {
    watch(() => session.uid, (uid) => {
        if (uid && uid !== pour) void synchroniserAlertes();
    }, { immediate: true });
    const { donnees } = useRequete(() =>
        session.uid
            ? query(collection(db, 'utilisateurs', session.uid, 'alertes'), where('active', '==', true), where('lueLe', '==', null), where('archiveeLe', '==', null))
            : null,
    );
    return computed(() => donnees.value.length);
}
