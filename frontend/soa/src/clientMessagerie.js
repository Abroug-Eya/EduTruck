// src/clientMessagerie.js
// Client SOAP du frontend pour la messagerie étudiant ⇄ enseignant.
// Parle au backend via /soap/etudiants (proxy vers http://localhost:3006/soap/etudiants),
// comme clientEtudiants.js. La messagerie est hébergée par etudiants-service : c'est le
// shared store qui relie les deux portails (un message écrit par l'étudiant apparaît
// côté enseignant et inversement).

import { getJeton } from "./clientEsb";

const ENDPOINT = "/soap/etudiants";
const NS = "http://example.com/etudiants";

const esc = (s = "") =>
  String(s).replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c],
  );

// Document/literal : l'élément racine est "<operation>Request" et la réponse "<operation>Response".
// Le WSDL qualifie les éléments enfants (elementFormDefault="qualified").
async function call(op, fields) {
  const body = Object.entries(fields)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `<${k}>${esc(v)}</${k}>`)
    .join("");

  const envelope = `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${op}Request xmlns="${NS}">${body}</${op}Request></soap:Body></soap:Envelope>`;

  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        SOAPAction: `"${op}"`,
      },
      body: envelope,
    });
  } catch {
    throw new Error(
      "Service de messagerie injoignable. Vérifiez qu'il est démarré (port 3006).",
    );
  }

  if (res.status === 502 || res.status === 503 || res.status === 504) {
    throw new Error(
      `Service de messagerie injoignable (HTTP ${res.status}). Vérifiez qu'il est démarré (port 3006).`,
    );
  }

  const text = await res.text();
  const doc = new DOMParser().parseFromString(text, "text/xml");

  if (doc.getElementsByTagName("parsererror").length) {
    throw new Error(`Réponse invalide du serveur (HTTP ${res.status}).`);
  }

  const fault =
    doc.getElementsByTagNameNS("*", "faultstring")[0] ||
    doc.getElementsByTagNameNS("*", "Text")[0];
  if (fault) throw new Error(fault.textContent);

  const resp = doc.getElementsByTagNameNS("*", `${op}Response`)[0];
  if (!resp) {
    throw new Error(`Réponse invalide du serveur (HTTP ${res.status}).`);
  }

  return resp;
}

const texte = (node, name) =>
  node.getElementsByTagNameNS("*", name)[0]?.textContent ?? "";

// Analyse un élément <messageObjet> (type MessageType du WSDL).
const parseMessageNode = (n) => ({
  id: Number(texte(n, "id")),
  etudiantId: Number(texte(n, "etudiantId")),
  enseignantId: Number(texte(n, "enseignantId")),
  expediteur: texte(n, "expediteur"),
  texte: texte(n, "texte"),
  matiere: texte(n, "matiere"),
  lu: texte(n, "lu") === "true",
  date: texte(n, "date") || new Date().toISOString(),
});

// Vérifie success=false et lève une erreur avec le vrai message.
const checkSuccess = (resp, op) => {
  if (texte(resp, "success") === "false") {
    const err = new Error(texte(resp, "message") || "Opération refusée.");
    err.code = texte(resp, "code");
    throw err;
  }
  return resp;
};

/* ---------------- Étudiant ---------------- */

/**
 * L'étudiant envoie un message à un enseignant.
 * @returns {Promise<{id, etudiantId, enseignantId, expediteur, texte, matiere, lu, date}>}
 */
export async function envoyerMessageEtudiant({ enseignantId, matiere, texte: txt }) {
  const resp = checkSuccess(
    await call("envoyerMessageEtudiant", {
      jeton: getJeton(),
      enseignantId: String(enseignantId),
      matiere: matiere || undefined,
      texte: txt,
    }),
    "envoyerMessageEtudiant",
  );
  const node = [...resp.children].find((n) => n.localName === "messageObjet");
  return node ? parseMessageNode(node) : null;
}

/**
 * Toutes les conversations de l'étudiant connecté (groupées par enseignant),
 * avec dernier message + non-lus. Renvoie [] si aucune.
 * @returns {Promise<Array<{enseignantId, dernierMessage, nonLus, messages}>>}
 */
export async function listerConversationsEtudiant() {
  const resp = checkSuccess(
    await call("listerConversationsEtudiant", { jeton: getJeton() }),
    "listerConversationsEtudiant",
  );
  const json = texte(resp, "conversationsJson") || "[]";
  try {
    return JSON.parse(json);
  } catch {
    return [];
  }
}

/** Marque comme lus les messages envoyés par l'enseignant dans une conversation. */
export async function marquerMessagesLusEtudiant(enseignantId) {
  const resp = checkSuccess(
    await call("marquerMessagesLusEtudiant", {
      jeton: getJeton(),
      enseignantId: String(enseignantId),
    }),
    "marquerMessagesLusEtudiant",
  );
  return texte(resp, "success") !== "false";
}

/** L'étudiant supprime un de ses propres messages. */
export async function supprimerMessageEtudiant(messageId) {
  const resp = checkSuccess(
    await call("supprimerMessageEtudiant", {
      jeton: getJeton(),
      messageId: String(messageId),
    }),
    "supprimerMessageEtudiant",
  );
  return texte(resp, "success") !== "false";
}

/** L'étudiant modifie le texte d'un de ses propres messages. */
export async function modifierMessageEtudiant(messageId, texteMsg) {
  const resp = checkSuccess(
    await call("modifierMessageEtudiant", {
      jeton: getJeton(),
      messageId: String(messageId),
      texte: texteMsg,
    }),
    "modifierMessageEtudiant",
  );
  const node = [...resp.children].find((n) => n.localName === "messageObjet");
  return node ? parseMessageNode(node) : null;
}

/* ---------------- Enseignant ---------------- */

/**
 * L'enseignant envoie un message à un étudiant.
 * @returns {Promise<{id, etudiantId, enseignantId, expediteur, texte, matiere, lu, date}>}
 */
export async function envoyerMessageEnseignant({ etudiantId, matiere, texte: txt }) {
  const resp = checkSuccess(
    await call("envoyerMessageEnseignant", {
      jeton: getJeton(),
      etudiantId: String(etudiantId),
      matiere: matiere || undefined,
      texte: txt,
    }),
    "envoyerMessageEnseignant",
  );
  const node = [...resp.children].find((n) => n.localName === "messageObjet");
  return node ? parseMessageNode(node) : null;
}

/**
 * Toutes les conversations de l'enseignant connecté (groupées par étudiant),
 * enrichies des données académiques (numeroEtudiant, niveau, filiere, specialite, groupe).
 * @returns {Promise<Array<{etudiantId, numeroEtudiant, niveau, filiere, specialite, groupe, dernierMessage, nonLus, messages}>>}
 */
export async function listerConversationsEnseignant() {
  const resp = checkSuccess(
    await call("listerConversationsEnseignant", { jeton: getJeton() }),
    "listerConversationsEnseignant",
  );
  const json = texte(resp, "conversationsJson") || "[]";
  try {
    return JSON.parse(json);
  } catch {
    return [];
  }
}

/** Marque comme lus les messages envoyés par l'étudiant dans une conversation. */
export async function marquerMessagesLusEnseignant(etudiantId) {
  const resp = checkSuccess(
    await call("marquerMessagesLusEnseignant", {
      jeton: getJeton(),
      etudiantId: String(etudiantId),
    }),
    "marquerMessagesLusEnseignant",
  );
  return texte(resp, "success") !== "false";
}

/** L'enseignant supprime un de ses propres messages. */
export async function supprimerMessageEnseignant(messageId) {
  const resp = checkSuccess(
    await call("supprimerMessageEnseignant", {
      jeton: getJeton(),
      messageId: String(messageId),
    }),
    "supprimerMessageEnseignant",
  );
  return texte(resp, "success") !== "false";
}

/** L'enseignant modifie le texte d'un de ses propres messages. */
export async function modifierMessageEnseignant(messageId, texteMsg) {
  const resp = checkSuccess(
    await call("modifierMessageEnseignant", {
      jeton: getJeton(),
      messageId: String(messageId),
      texte: texteMsg,
    }),
    "modifierMessageEnseignant",
  );
  const node = [...resp.children].find((n) => n.localName === "messageObjet");
  return node ? parseMessageNode(node) : null;
}
