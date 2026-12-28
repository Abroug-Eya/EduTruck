// src/pages/Etudiant/utils/donneesMessagerie.js
// Messagerie étudiant ⇄ enseignants — RELIÉE AU BACKEND.
//
// Avant : les enseignants étaient lus dans le tableau statique SEMESTRES (toujours
// vide : matieres: []) et les messages vivaient dans localStorage sous la clé
// "messagerie-etudiant-v1" (non scopée par utilisateur), avec DEMO_REPONSE_AUTO qui
// générait de fausses réponses. Rien ne croisait entre les comptes étudiant/enseignant.
//
// Maintenant :
//  - la liste des enseignants vient du matiere-service (matières de la classe de
//    l'étudiant → enseignants affectés via enseignantsParMatiere) : PLUS JAMAIS vide ;
//  - les messages sont persistés et livrés par etudiants-service (clientMessagerie) :
//    un message écrit ici apparaît côté enseignant et inversement ;
//  - plus de réponse automatique de démo (DEMO_REPONSE_AUTO conservé à false pour
//    compatibilité d'import) ;
//  - plus de localStorage : la source de vérité est le backend, donc pas de fuite
//    entre comptes sur un appareil partagé.

import { getIdUtilisateur } from "../../../clientEsb";
import { obtenirEtudiant } from "../../../clientEtudiants";
import { listerMatieres, enseignantsParMatiere } from "../../../clientMatiere";
import {
  envoyerMessageEtudiant,
  listerConversationsEtudiant,
  marquerMessagesLusEtudiant,
} from "../../../clientMessagerie";

// Compatibilité d'import : le composant Messagerie.jsx importait DEMO_REPONSE_AUTO.
// Désactivé définitivement (plus de fausse réponse automatique).
export const DEMO_REPONSE_AUTO = false;

const COULEURS = ["#e74b60", "#ff9a62", "#8a8cf0", "#3fb6a0", "#e8a33d", "#b36cd9"];

const sansAccent = (s) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Enseignants que l'étudiant peut contacter : déduits des matières de SA classe
 * (niveau/filiere/spécialité) via le matiere-service, puis des affectations
 * enseignant↔matière. Plus jamais lus dans un tableau statique vide.
 *
 * @returns {Promise<Array<{id:number, nom:string, matieres:string[], initiales:string, couleur:string, email:string, disponibilite:string}>>}
 */
export async function listerEnseignants() {
  const idUtilisateur = getIdUtilisateur();
  if (!idUtilisateur) return [];

  // Dossier académique de l'étudiant (niveau/filière/spécialité).
  let dossier = null;
  try {
    const r = await obtenirEtudiant(idUtilisateur);
    dossier = r?.etudiant || null;
  } catch {
    /* service étudiants indisponible : liste vide */
    return [];
  }
  if (!dossier?.niveau || !dossier?.filiere || !dossier?.specialite) return [];

  // Matières de la classe de l'étudiant.
  let matieresClasse = [];
  try {
    const mRes = await listerMatieres({
      niveau: dossier.niveau,
      filiere: dossier.filiere,
      specialite: dossier.specialite,
      limit: 100,
    });
    matieresClasse = mRes.matieres || [];
  } catch {
    /* matiere-service indisponible : liste vide */
    return [];
  }
  if (!matieresClasse.length) return [];

  // Pour chaque matière, les enseignants affectés (matiere-service).
  // On agrège par enseignantId en collectant les matières qu'il enseigne.
  const map = new Map(); // enseignantId -> { matieres: Set }
  await Promise.all(
    matieresClasse.map(async (m) => {
      try {
        const { enseignants } = await enseignantsParMatiere(m.id);
        for (const ens of enseignants || []) {
          const eid = Number(ens.enseignantId);
          if (!Number.isInteger(eid) || eid <= 0) continue;
          if (!map.has(eid)) map.set(eid, { matieres: new Set() });
          if (m.nom_matiere) map.get(eid).matieres.add(m.nom_matiere);
        }
      } catch {
        /* une matière sans affectation : on ignore */
      }
    }),
  );

  return [...map.entries()].map(([eid, { matieres }], i) => {
    const listeMatieres = [...matieres];
    // Nom affiché : on n'a pas accès au nom réel de l'enseignant depuis le
    // service étudiants/matière (l'identité reste dans l'Authentication Service,
    // non exposée aux étudiants). On affiche donc un libellé basé sur ses matières.
    const nom =
      listeMatieres.length > 0
        ? `Enseignant — ${listeMatieres.join(" · ")}`
        : `Enseignant #${eid}`;
    return {
      id: eid,
      nom,
      matieres: listeMatieres,
      initiales: "EN",
      couleur: COULEURS[i % COULEURS.length],
      email: "",
      disponibilite: "",
    };
  });
}

/**
 * Toutes les conversations de l'étudiant : enseignants (matiere-service) + messages
 * persistés (etudiants-service). Les enseignants sans message apparaissent avec une
 * conversation vide (« Démarrer la conversation »).
 *
 * @returns {Promise<Array<{enseignant, messages}>>}
 */
export async function chargerConversations() {
  const [enseignants, conversations] = await Promise.all([
    listerEnseignants(),
    listerConversationsEtudiant().catch(() => []),
  ]);

  // Index des messages par enseignantId.
  const msgsParEns = new Map();
  for (const c of conversations) {
    msgsParEns.set(Number(c.enseignantId), c.messages || []);
  }

  const convs = enseignants.map((enseignant) => ({
    enseignant,
    messages: (msgsParEns.get(Number(enseignant.id)) || []).map(normaliserMessage),
  }));

  const dernier = (c) =>
    c.messages.length
      ? new Date(c.messages[c.messages.length - 1].date).getTime()
      : 0;

  // Récentes d'abord, puis les conversations vides par ordre alphabétique.
  return convs.sort(
    (a, b) =>
      dernier(b) - dernier(a) ||
      a.enseignant.nom.localeCompare(b.enseignant.nom, "fr"),
  );
}

// Un message backend ({expediteur, lu, ...}) → forme attendue par le composant
// ({de, lu, ...}) afin que nonLus() et l'UI restent inchangés.
const normaliserMessage = (m) => ({
  id: m.id,
  de: m.expediteur, // "etudiant" | "enseignant"
  texte: m.texte,
  matiere: m.matiere || "",
  date: m.date,
  lu: m.lu === true,
});

/**
 * L'étudiant envoie un message à un enseignant. Persisté côté backend ; visible
 * par l'enseignant. Retourne les conversations rafraîchies (même contrat qu'avant).
 */
export async function envoyerMessage(enseignantId, { texte, matiere }) {
  await envoyerMessageEtudiant({
    enseignantId,
    matiere: matiere || undefined,
    texte: texte.trim().slice(0, 1000),
  });
  return chargerConversations();
}

/** Marque comme lus les messages de l'enseignant dans la conversation ouverte. */
export async function marquerLu(enseignantId) {
  await marquerMessagesLusEtudiant(enseignantId);
  return chargerConversations();
}

/* ---------------- Affichage (inchangé) ---------------- */

export const formatHeure = (iso) =>
  new Date(iso).toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
  });

export function libelleJour(iso) {
  const d = new Date(iso);
  const auj = new Date();
  const hier = new Date();
  hier.setDate(auj.getDate() - 1);
  const meme = (a, b) => a.toDateString() === b.toDateString();
  if (meme(d, auj)) return "Aujourd'hui";
  if (meme(d, hier)) return "Hier";
  return d.toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export const nonLus = (conv) =>
  conv.messages.filter((m) => m.de === "enseignant" && !m.lu).length;

export const SUGGESTIONS = [
  {
    label: "Question sur le cours",
    texte: (m) =>
      `Bonjour, j'ai une question sur le cours${m ? ` de ${m}` : ""} : `,
  },
  {
    label: "Demander un rendez-vous",
    texte: () =>
      "Bonjour, serait-il possible d'avoir un rendez-vous cette semaine ? Je suis disponible ",
  },
  {
    label: "Question sur ma note",
    texte: (m) =>
      `Bonjour, j'aimerais comprendre ma note${m ? ` en ${m}` : ""} et consulter ma copie si possible. `,
  },
];
