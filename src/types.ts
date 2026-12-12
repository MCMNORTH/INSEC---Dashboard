import type { Echeance, Role } from '@shared/domaine';
import type { Timestamp } from 'firebase/firestore';

export interface Formation {
    id: string;
    code: string;
    nom: string;
    libelle: string;
    dureeAnnees: number;
    niveauDiplome?: string;
    creditsTotal?: number;
    active?: boolean;
    sourceUrl?: string;
    sourceVerifieeLe?: string;
}

export interface Ue {
    id: string;
    code: string;
    libelle: string;
    credits: number;
    formationId: string;
    anneeParcours: number;
    ordre?: number;
    active?: boolean;
}

export interface Annee {
    id: string;
    libelle: string;
}

export interface Etudiant {
    id: string;
    nom: string;
    prenom: string;
    email: string | null;
    dateNaissance?: string | null;
    telephone: string | null;
    statut: string;
    derniere: { inscriptionId: string; formationId: string; anneeId: string; statut: string } | null;
    formationIds: string[];
    anneeIds: string[];
}

export interface Inscription {
    id: string;
    etudiantId: string;
    formationId: string;
    anneeId: string;
    anneeParcours: number;
    dateInscription: string | null;
    numeroIntec: string | null;
    statut: string;
    ueIds: string[];
    /** Validation des acquis facturée avec l'inscription (absent sur les anciennes inscriptions = « aucune »). */
    validationAcquis?: 'aucune' | 'VES' | 'VAPP' | 'VAPP+VES';
    /** UE dispensées par décision VES : ni suivies ni facturées. */
    ueDispenseesIds?: string[];
    montantDu: number;
    montantRemise: number;
    noteFinanciere: string | null;
    totalVerse: number;
    financeur?: 'etudiant' | 'bumex';
    montantBumex?: number;
    statutBumex?: 'a_regler' | 'reglee';
    dateReglementBumex?: string | null;
    referenceBumex?: string | null;
    motifAnnulationBumex?: string | null;
    echeances: Echeance[];
    derniereRelanceLe?: string | null;
    nbRelances?: number;
    ordre: number;
    creeLe?: Timestamp;
}

export interface ResultatHistorique {
    id: string;
    anneeId: string;
    codeUe: string;
    libelleUe: string;
    dateExamen: string;
    source: string;
    nomSource: string;
    etudiantId: string | null;
    inscriptionId: string | null;
    note: number | null;
    noteSource: string;
    presence: 'Présent' | 'Absent';
    ecarts: string[];
}

export interface Versement {
    id: string;
    inscriptionId: string;
    etudiantId: string;
    montant: number;
    dateVersement: string;
    statut: string;
    modePaiement: string;
    reference: string | null;
    note: string | null;
    numeroRecu: string;
    motifRejet?: string | null;
    motifAnnulation?: string | null;
    /** Dernier envoi manuel du reçu par e-mail. */
    recuEnvoyeLe?: { toDate(): Date } | null;
    recuEnvoyeA?: string | null;
    nbEnvoisRecu?: number;
}

export interface Examen {
    id: string;
    ueId: string;
    formationId: string;
    anneeId: string;
    session: string;
    dateExamen: Timestamp;
    salle: string | null;
    noteSur: number;
    seuilValidation: number;
    statut: string;
    nbConvoques: number;
    sujetsRecusLe?: string | null;
    nombreSujetsRecus?: number | null;
    salleConfirmee?: boolean;
    surveillanceConfirmee?: boolean;
    nombreCopiesRassemblees?: number | null;
    copiesEnvoyeesLe?: string | null;
    referenceEnvoiCopies?: string | null;
}

export interface Resultat {
    id: string;
    examenId: string;
    inscriptionId: string;
    etudiantId: string;
    ueId: string;
    anneeId: string;
    session: string;
    dateExamen: Timestamp;
    salle: string | null;
    noteSur: number;
    seuilValidation: number;
    statutExamen: string;
    presence: string;
    note: number | null;
    commentaire: string | null;
    valide: boolean;
    numeroConvocation: number;
    convocationEnvoiStatut?: 'En cours' | 'Envoyée' | 'Échec' | null;
    /** false : note nouvelle ou corrigée, pas encore envoyée à l'étudiant (absent = déjà envoyée, ancien fonctionnement). */
    resultatPublie?: boolean;
    convocationEnvoyeeLe?: Timestamp | null;
    convocationEnvoiDemarreeLe?: Timestamp | null;
}

export interface Piece {
    id: string;
    etudiantId: string;
    type: string;
    nomOriginal: string;
    mimeType: string;
    taille: number;
    statut: string;
    dateExpiration: string | null;
    note: string | null;
    creeLe?: Timestamp;
}

export interface Utilisateur {
    id: string;
    nom: string;
    email: string;
    role: Role;
    etudiantId: string | null;
    enseignantId: string | null;
    actif: boolean;
    photo?: string | null;
}

export interface Rappel {
    id: string;
    etudiantId: string | null;
    inscriptionId: string | null;
    etudiantNom: string | null;
    /** AAAA-MM-JJ */
    dateRappel: string;
    note: string | null;
    statut: 'À faire' | 'Fait' | 'Annulé';
    faitLe: string | null;
    /** Vrai si la relance a été envoyée à l'étudiant depuis ce rappel. */
    relanceEnvoyee?: boolean;
}

export interface Alerte {
    id: string;
    cle: string;
    type: string;
    niveau: 'danger' | 'warning' | 'success' | 'info';
    titre: string;
    message: string;
    lien: string | null;
    active: boolean;
    lueLe: Timestamp | null;
    archiveeLe: Timestamp | null;
    modifieLe?: Timestamp;
}

export interface JournalEmail {
    id: string;
    destinataire: string;
    nomDestinataire: string | null;
    type: string;
    sujet: string;
    nomPieceJointe?: string;
    statut: string;
    erreur: string | null;
    creeLe?: Timestamp;
}

export interface JournalAudit {
    id: string;
    acteurId: string | null;
    acteur: string | null;
    action: string;
    modele: string | null;
    modeleId: string | null;
    description: string;
    avant: Record<string, unknown> | null;
    apres: Record<string, unknown> | null;
    adresseIp: string | null;
    operation: string | null;
    creeLe?: Timestamp;
}

export interface Sauvegarde {
    id: string;
    nom: string;
    motif: string;
    statut: string;
    integrite: boolean;
    erreur: string | null;
    bucket: string;
    nbDocuments?: number;
    creeLe?: Timestamp;
}
