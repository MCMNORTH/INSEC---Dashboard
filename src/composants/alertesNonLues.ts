import { collection, query, where } from 'firebase/firestore';
import { computed, watch } from 'vue';
import { appeler } from '../api';
import { useRequete } from '../donnees';
import { db } from '../firebase';
import { session } from '../session';

// Recalcule les alertes une fois par connexion (rappels arrivés à échéance, retards…) pour que le compteur
// de la cloche soit à jour sans devoir ouvrir la page Alertes.
let synchronisePour: string | null = null;

export function useAlertesNonLues() {
    watch(() => session.uid, (uid) => {
        if (!uid || uid === synchronisePour) return;
        synchronisePour = uid;
        appeler('synchroniserAlertes').catch(() => { synchronisePour = null; });
    }, { immediate: true });
    const { donnees } = useRequete(() =>
        session.uid
            ? query(collection(db, 'utilisateurs', session.uid, 'alertes'), where('active', '==', true), where('lueLe', '==', null), where('archiveeLe', '==', null))
            : null,
    );
    return computed(() => donnees.value.length);
}
