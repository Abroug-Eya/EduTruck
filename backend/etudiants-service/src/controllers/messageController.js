// Messagerie étudiant ⇄ enseignant (SOAP, même schéma que etudiantController).
//
// Shared store : un message écrit par l'étudiant (envoyerMessageEtudiant) est
// persisté ici et apparaît côté enseignant (listerConversationsEnseignant) et
// inversement. C'est ce qui relie les deux portails précédemment isolés.
//
// Règles :
//  - l'identité (idUtilisateur, rôle) vient TOUJOURS de l'Authentication Service
//    via authenticateWithRole(jeton, ...) — jamais du jeton ni de la saisie ;
//  - un étudiant n'accède qu'à ses propres conversations (etudiantId = son id) ;
//  - un enseignant n'accède qu'à ses propres conversations (enseignantId = son id) ;
//  - fail closed : service d'auth indisponible => NON_AUTORISE.

const { Op } = require("sequelize");
const { Message } = require("../models");
const { Etudiant } = require("../models");
const {
  CODES,
  ROLES,
  authenticateWithRole,
} = require("../services/authorization");
const { parseId, trimIfString, estAbsent } = require("../utils/validators");

const MAX_TEXT = 1000;

const ok = (message, extra = {}) => ({
  success: true,
  message,
  code: CODES.OK,
  ...extra,
});

const fail = (code, message, extra = {}) => ({
  success: false,
  message,
  code,
  ...extra,
});

const failFromAuth = (auth) => fail(auth.code, auth.message);

// Classification des erreurs de base de données. Au lieu du message générique
// "Erreur interne", on renvoie la cause réelle (actionnable) pour permettre le
// diagnostic côté client — notamment la cause la plus fréquente : la table
// `messages` absente parce que la migration n'a pas été exécutée.
const failFromDbError = (error, label) => {
  if (error.name === "SequelizeUniqueConstraintError") {
    return fail(CODES.DONNEES_INVALIDES, "Données en double non autorisées.");
  }
  if (error.name === "SequelizeValidationError") {
    const messages = [...new Set((error.errors || []).map((e) => e.message))];
    return fail(
      CODES.DONNEES_INVALIDES,
      messages.join(" ") || "Données invalides.",
    );
  }
  const detail = String(error && error.message ? error.message : "");
  console.error(`${label} error:`, error && error.name, detail);

  // Table ou colonne manquante -> message actionnable (cause n°1).
  if (
    error.name === "SequelizeDatabaseError" &&
    /does not exist|introuvable|relation/i.test(detail)
  ) {
    return fail(
      CODES.ERREUR,
      "La table « messages » (ou une colonne) est introuvable en base. " +
        "Exécutez la migration : npm run db:migrate dans backend/etudiants-service. " +
        `(détail : ${detail})`,
    );
  }
  if (
    error.name === "SequelizeConnectionError" ||
    error.name === "SequelizeConnectionRefusedError" ||
    /connect|ECONNREFUSED|terminating/i.test(detail)
  ) {
    return fail(
      CODES.ERREUR,
      "Base de données injoignable. Vérifiez que Postgres est démarré et que le .env est correct.",
    );
  }
  // Autre erreur : on renvoie le vrai message pour permettre le diagnostic.
  return fail(
    CODES.ERREUR,
    detail
      ? `Erreur interne du service de messagerie : ${detail}`
      : "Erreur interne du service de messagerie.",
  );
};

// Représentation SOAP d'un message (champs plats, comme toSoapEtudiant).
const toSoapMessage = (m) => ({
  id: m.id,
  etudiantId: m.etudiantId,
  enseignantId: m.enseignantId,
  expediteur: m.expediteur,
  texte: m.texte ?? "",
  matiere: m.matiere ?? "",
  lu: m.lu === true,
  date: new Date(m.createdAt).toISOString(),
});

// Valide le texte d'un message (non vide après rognage, <= 1000 caractères).
const validerTexte = (input) => {
  const texte = trimIfString(input);
  if (estAbsent(texte)) {
    return { erreur: "Le texte du message est obligatoire." };
  }
  if (texte.length > MAX_TEXT) {
    return {
      erreur: `Le texte du message ne doit pas dépasser ${MAX_TEXT} caractères.`,
    };
  }
  return { texte };
};

// Rogne la matière (facultative) à 200 caractères.
const normaliserMatiere = (input) => {
  const m = trimIfString(input);
  if (estAbsent(m)) return "";
  return m.slice(0, 200);
};

/* ================================================================
 *  ÉTUDIANT
 * ================================================================ */

// 1. envoyerMessageEtudiant : l'étudiant authentifié écrit à un enseignant.
//    Le message est persisté avec expediteur = "etudiant", lu = false
//    (l'enseignant ne l'a pas encore lu). Il apparaîtra côté enseignant.
const envoyerMessageEtudiant = async (args) => {
  try {
    const input = args || {};

    const auth = await authenticateWithRole(input.jeton, [ROLES.ETUDIANT]);
    if (!auth.ok) return failFromAuth(auth);

    const enseignantId = parseId(input.enseignantId);
    if (enseignantId === null) {
      return fail(
        CODES.DONNEES_INVALIDES,
        "L'identifiant de l'enseignant doit être un entier strictement positif.",
      );
    }

    const { texte, erreur } = validerTexte(input.texte);
    if (erreur) return fail(CODES.DONNEES_INVALIDES, erreur);

    const etudiantId = auth.user.idUtilisateur;

    const message = await Message.create({
      etudiantId,
      enseignantId,
      expediteur: "etudiant",
      texte,
      matiere: normaliserMatiere(input.matiere),
      lu: false,
    });

    return ok("Message envoyé.", { message: toSoapMessage(message) });
  } catch (error) {
    return failFromDbError(error, "envoyerMessageEtudiant");
  }
};

// 2. listerConversationsEtudiant : toutes les conversations de l'étudiant
//    (groupées par enseignant), avec dernier message + non-lus.
//    Renvoie conversationsJson (tableau JSON) — même convention que
//    GetStudentsByClass.etudiantsJson.
const listerConversationsEtudiant = async (args) => {
  try {
    const input = args || {};

    const auth = await authenticateWithRole(input.jeton, [ROLES.ETUDIANT]);
    if (!auth.ok) return failFromAuth(auth);

    const etudiantId = auth.user.idUtilisateur;

    const messages = await Message.findAll({
      where: { etudiantId },
      order: [["createdAt", "ASC"]],
      raw: true,
    });

    const parEns = new Map();
    for (const m of messages) {
      const liste = parEns.get(m.enseignantId) || [];
      liste.push(m);
      parEns.set(m.enseignantId, liste);
    }

    const conversations = [...parEns.entries()].map(([enseignantId, liste]) => {
      const dernier = liste[liste.length - 1];
      const nonLus = liste.filter(
        (m) => m.expediteur === "enseignant" && m.lu !== true,
      ).length;
      return {
        enseignantId: Number(enseignantId),
        dernierMessage: toSoapMessage(dernier),
        nonLus,
        messages: liste.map(toSoapMessage),
      };
    });

    return ok("Conversations de l'étudiant.", {
      conversationsJson: JSON.stringify(conversations),
    });
  } catch (error) {
    return failFromDbError(error, "listerConversationsEtudiant");
  }
};

// 3. marquerMessagesLusEtudiant : marque comme lus les messages envoyés par
//    l'enseignant dans la conversation (etudiantId, enseignantId).
const marquerMessagesLusEtudiant = async (args) => {
  try {
    const input = args || {};

    const auth = await authenticateWithRole(input.jeton, [ROLES.ETUDIANT]);
    if (!auth.ok) return failFromAuth(auth);

    const enseignantId = parseId(input.enseignantId);
    if (enseignantId === null) {
      return fail(
        CODES.DONNEES_INVALIDES,
        "L'identifiant de l'enseignant doit être un entier strictement positif.",
      );
    }

    const etudiantId = auth.user.idUtilisateur;

    await Message.update(
      { lu: true },
      {
        where: {
          etudiantId,
          enseignantId,
          expediteur: "enseignant",
          lu: false,
        },
      },
    );

    return ok("Messages marqués comme lus.");
  } catch (error) {
    return failFromDbError(error, "marquerMessagesLusEtudiant");
  }
};

// Helper : l'étudiant ne peut supprimer/modifier que ses propres messages
// (expediteur = "etudiant") dans une conversation dont il est partie.
const chargerMessageEtudiant = async (etudiantId, messageId) => {
  const message = await Message.findOne({
    where: { id: messageId, etudiantId, expediteur: "etudiant" },
  });
  if (!message) {
    return {
      echec: fail(
        CODES.INTROUVABLE,
        "Message introuvable ou vous n'êtes pas l'auteur.",
      ),
    };
  }
  return { message };
};

// 4. supprimerMessageEtudiant : l'étudiant supprime un de SES messages.
const supprimerMessageEtudiant = async (args) => {
  try {
    const input = args || {};

    const auth = await authenticateWithRole(input.jeton, [ROLES.ETUDIANT]);
    if (!auth.ok) return failFromAuth(auth);

    const messageId = parseId(input.messageId);
    if (messageId === null) {
      return fail(
        CODES.DONNEES_INVALIDES,
        "L'identifiant du message doit être un entier strictement positif.",
      );
    }

    const etudiantId = auth.user.idUtilisateur;
    const { message, echec } = await chargerMessageEtudiant(
      etudiantId,
      messageId,
    );
    if (echec) return echec;

    await message.destroy();
    return ok("Message supprimé.");
  } catch (error) {
    return failFromDbError(error, "supprimerMessageEtudiant");
  }
};

// 5. modifierMessageEtudiant : l'étudiant modifie le texte d'un de SES messages.
const modifierMessageEtudiant = async (args) => {
  try {
    const input = args || {};

    const auth = await authenticateWithRole(input.jeton, [ROLES.ETUDIANT]);
    if (!auth.ok) return failFromAuth(auth);

    const messageId = parseId(input.messageId);
    if (messageId === null) {
      return fail(
        CODES.DONNEES_INVALIDES,
        "L'identifiant du message doit être un entier strictement positif.",
      );
    }

    const { texte, erreur } = validerTexte(input.texte);
    if (erreur) return fail(CODES.DONNEES_INVALIDES, erreur);

    const etudiantId = auth.user.idUtilisateur;
    const { message, echec } = await chargerMessageEtudiant(
      etudiantId,
      messageId,
    );
    if (echec) return echec;

    message.texte = texte;
    await message.save();

    return ok("Message modifié.", { message: toSoapMessage(message) });
  } catch (error) {
    return failFromDbError(error, "modifierMessageEtudiant");
  }
};

/* ================================================================
 *  ENSEIGNANT
 * ================================================================ */

// 6. envoyerMessageEnseignant : l'enseignant authentifié écrit à un étudiant.
const envoyerMessageEnseignant = async (args) => {
  try {
    const input = args || {};

    const auth = await authenticateWithRole(input.jeton, [ROLES.ENSEIGNANT]);
    if (!auth.ok) return failFromAuth(auth);

    const etudiantId = parseId(input.etudiantId);
    if (etudiantId === null) {
      return fail(
        CODES.DONNEES_INVALIDES,
        "L'identifiant de l'étudiant doit être un entier strictement positif.",
      );
    }

    const { texte, erreur } = validerTexte(input.texte);
    if (erreur) return fail(CODES.DONNEES_INVALIDES, erreur);

    const enseignantId = auth.user.idUtilisateur;

    const message = await Message.create({
      etudiantId,
      enseignantId,
      expediteur: "enseignant",
      texte,
      matiere: normaliserMatiere(input.matiere),
      lu: false,
    });

    return ok("Message envoyé.", { message: toSoapMessage(message) });
  } catch (error) {
    return failFromDbError(error, "envoyerMessageEnseignant");
  }
};

// 7. listerConversationsEnseignant : toutes les conversations de l'enseignant
//    (groupées par étudiant), enrichies des données académiques de l'étudiant
//    (numeroEtudiant, niveau, filiere, specialite, groupe) issues de la table
//    `etudiants`. Renvoie conversationsJson.
const listerConversationsEnseignant = async (args) => {
  try {
    const input = args || {};

    const auth = await authenticateWithRole(input.jeton, [ROLES.ENSEIGNANT]);
    if (!auth.ok) return failFromAuth(auth);

    const enseignantId = auth.user.idUtilisateur;

    const messages = await Message.findAll({
      where: { enseignantId },
      order: [["createdAt", "ASC"]],
      raw: true,
    });

    const parEtu = new Map();
    for (const m of messages) {
      const liste = parEtu.get(m.etudiantId) || [];
      liste.push(m);
      parEtu.set(m.etudiantId, liste);
    }

    // Données académiques des étudiants concernés (table `etudiants`).
    const etudiantIds = [...parEtu.keys()];
    const etudiants = etudiantIds.length
      ? await Etudiant.findAll({
          where: { idUtilisateur: { [Op.in]: etudiantIds } },
          attributes: [
            "idUtilisateur",
            "numeroEtudiant",
            "niveau",
            "filiere",
            "specialite",
            "groupe",
          ],
          raw: true,
        })
      : [];
    const etuParId = new Map(etudiants.map((e) => [e.idUtilisateur, e]));

    const conversations = [...parEtu.entries()].map(([etudiantId, liste]) => {
      const dernier = liste[liste.length - 1];
      const nonLus = liste.filter(
        (m) => m.expediteur === "etudiant" && m.lu !== true,
      ).length;
      const dossier = etuParId.get(Number(etudiantId)) || {};
      return {
        etudiantId: Number(etudiantId),
        numeroEtudiant: dossier.numeroEtudiant || "",
        niveau: dossier.niveau || "",
        filiere: dossier.filiere || "",
        specialite: dossier.specialite || "",
        groupe: dossier.groupe || "",
        dernierMessage: toSoapMessage(dernier),
        nonLus,
        messages: liste.map(toSoapMessage),
      };
    });

    return ok("Conversations de l'enseignant.", {
      conversationsJson: JSON.stringify(conversations),
    });
  } catch (error) {
    return failFromDbError(error, "listerConversationsEnseignant");
  }
};

// 8. marquerMessagesLusEnseignant : marque comme lus les messages envoyés par
//    l'étudiant dans la conversation (etudiantId, enseignantId).
const marquerMessagesLusEnseignant = async (args) => {
  try {
    const input = args || {};

    const auth = await authenticateWithRole(input.jeton, [ROLES.ENSEIGNANT]);
    if (!auth.ok) return failFromAuth(auth);

    const etudiantId = parseId(input.etudiantId);
    if (etudiantId === null) {
      return fail(
        CODES.DONNEES_INVALIDES,
        "L'identifiant de l'étudiant doit être un entier strictement positif.",
      );
    }

    const enseignantId = auth.user.idUtilisateur;

    await Message.update(
      { lu: true },
      {
        where: {
          etudiantId,
          enseignantId,
          expediteur: "etudiant",
          lu: false,
        },
      },
    );

    return ok("Messages marqués comme lus.");
  } catch (error) {
    return failFromDbError(error, "marquerMessagesLusEnseignant");
  }
};

// Helper : l'enseignant ne peut supprimer/modifier que ses propres messages.
const chargerMessageEnseignant = async (enseignantId, messageId) => {
  const message = await Message.findOne({
    where: { id: messageId, enseignantId, expediteur: "enseignant" },
  });
  if (!message) {
    return {
      echec: fail(
        CODES.INTROUVABLE,
        "Message introuvable ou vous n'êtes pas l'auteur.",
      ),
    };
  }
  return { message };
};

// 9. supprimerMessageEnseignant : l'enseignant supprime un de SES messages.
const supprimerMessageEnseignant = async (args) => {
  try {
    const input = args || {};

    const auth = await authenticateWithRole(input.jeton, [ROLES.ENSEIGNANT]);
    if (!auth.ok) return failFromAuth(auth);

    const messageId = parseId(input.messageId);
    if (messageId === null) {
      return fail(
        CODES.DONNEES_INVALIDES,
        "L'identifiant du message doit être un entier strictement positif.",
      );
    }

    const enseignantId = auth.user.idUtilisateur;
    const { message, echec } = await chargerMessageEnseignant(
      enseignantId,
      messageId,
    );
    if (echec) return echec;

    await message.destroy();
    return ok("Message supprimé.");
  } catch (error) {
    return failFromDbError(error, "supprimerMessageEnseignant");
  }
};

// 10. modifierMessageEnseignant : l'enseignant modifie le texte d'un de SES messages.
const modifierMessageEnseignant = async (args) => {
  try {
    const input = args || {};

    const auth = await authenticateWithRole(input.jeton, [ROLES.ENSEIGNANT]);
    if (!auth.ok) return failFromAuth(auth);

    const messageId = parseId(input.messageId);
    if (messageId === null) {
      return fail(
        CODES.DONNEES_INVALIDES,
        "L'identifiant du message doit être un entier strictement positif.",
      );
    }

    const { texte, erreur } = validerTexte(input.texte);
    if (erreur) return fail(CODES.DONNEES_INVALIDES, erreur);

    const enseignantId = auth.user.idUtilisateur;
    const { message, echec } = await chargerMessageEnseignant(
      enseignantId,
      messageId,
    );
    if (echec) return echec;

    message.texte = texte;
    await message.save();

    return ok("Message modifié.", { message: toSoapMessage(message) });
  } catch (error) {
    return failFromDbError(error, "modifierMessageEnseignant");
  }
};

module.exports = {
  envoyerMessageEtudiant,
  listerConversationsEtudiant,
  marquerMessagesLusEtudiant,
  supprimerMessageEtudiant,
  modifierMessageEtudiant,
  envoyerMessageEnseignant,
  listerConversationsEnseignant,
  marquerMessagesLusEnseignant,
  supprimerMessageEnseignant,
  modifierMessageEnseignant,
};
