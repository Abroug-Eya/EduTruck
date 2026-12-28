import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useEnseignant } from "./dash/DonneesEnseignant.jsx";
import {
  envoyerMessageEnseignant,
  modifierMessageEnseignant,
  supprimerMessageEnseignant,
  marquerMessagesLusEnseignant,
} from "../../clientMessagerie";
import "./MessagesEnseignant.css";

const REPONSES_RAPIDES = [
  "Bien reçu, merci.",
  "Passez me voir après le cours.",
  "Votre note a été vérifiée.",
  "Je vous réponds en cours.",
];

const heure = (iso) =>
  new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const jourLong = (iso) =>
  new Date(iso).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const memeJour = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const dateCourte = (iso) =>
  memeJour(iso, new Date().toISOString())
    ? heure(iso)
    : new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const initiales = (nom) => {
  const [a, b] = nom.split(" ");
  return (a?.[0] || "") + (b?.[0] || "");
};

const Ico = ({ d, size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
       strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const TRASH = "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3";
const EDIT = "M4 20h4l10-10-4-4L4 16v4zM13 7l4 4";
const SEND = "M4 12l16-8-6 16-3-7-7-1z";

// Messagerie enseignant ⇄ étudiant — RELIÉE AU BACKEND (etudiants-service).
// Avant : messages dans localStorage sous `edutruck_teacher_msgs_${teacherId}`,
// clés `${className}|${numeroEtudiant}` (sans groupe ni identifiant réel) ;
// rien ne croisait avec le portail étudiant.
// Maintenant : conversations persistées et livrées par etudiants-service, clés par
// idUtilisateur réel de l'étudiant, mutations via clientMessagerie + reloadMessages.
export default function MessagesEnseignant() {
  const uid = useId().replace(/:/g, "");
  const confirmTitleId = `mt-confirm-${uid}`;
  const { cls, messages, reloadMessages } = useEnseignant();
  const matieres = useMemo(
    () => (cls?.mats || []).map((m) => m.nom),
    [cls],
  );
  // Étudiants RÉELS du groupe sélectionné (objets avec id, numeroEtudiant, groupe).
  const classStudents = cls?.etudiants || [];
  const className = cls?.nom || "Classe";
  const groupe = cls?.groupe || "";

  const [selected, setSelected] = useState(null); // idUtilisateur de l'étudiant
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [matiere, setMatiere] = useState("");
  const [editId, setEditId] = useState(null);
  const [editText, setEditText] = useState("");
  const [sending, setSending] = useState(false);
  const threadRef = useRef(null);
  const confirmDialogRef = useRef(null);

  // Light-dismiss fallback for Safari without closedBy
  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return undefined;

    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onDown = (e) => {
      pressedOutside = outside(e);
    };
    const onUp = (e) => {
      if (pressedOutside && outside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  // Réinitialise la sélection quand le groupe change (les étudiants changent).
  useEffect(() => {
    setSelected(null);
    setEditId(null);
    setDraft("");
  }, [className, groupe]);

  /* ---------- Liste des conversations ---------- */
  const convs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return classStudents
      .map((s) => {
        const list = messages[s.id] || [];
        return {
          id: s.id,
          numero: s.numeroEtudiant || `#${s.id}`,
          list,
          last: list[list.length - 1] || null,
          unread: list.filter((m) => m.de === "etudiant" && !m.lu).length,
        };
      })
      .filter((c) => !q || c.numero.toLowerCase().includes(q))
      .sort((a, b) => {
        if (a.unread !== b.unread) return b.unread - a.unread;
        if (a.last && b.last) return b.last.date.localeCompare(a.last.date);
        if (a.last) return -1;
        if (b.last) return 1;
        return a.numero.localeCompare(b.numero);
      });
  }, [classStudents, messages, search]);

  const activeSelected =
    selected && classStudents.some((s) => s.id === selected) ? selected : null;
  const activeStudent = activeSelected
    ? classStudents.find((s) => s.id === activeSelected)
    : null;
  const totalUnread = convs.reduce((s, c) => s + c.unread, 0);
  const thread = activeSelected ? messages[activeSelected] || [] : [];

  // Ouvrir une conversation : marque les messages de l'étudiant comme lus (backend).
  const open = async (id) => {
    setSelected(id);
    setEditId(null);
    setDraft("");
    if ((messages[id] || []).some((m) => m.de === "etudiant" && !m.lu)) {
      try {
        await marquerMessagesLusEnseignant(id);
        await reloadMessages();
      } catch (e) {
        console.error("marquerMessagesLusEnseignant:", e.message);
      }
    }
  };

  // Défilement vers le dernier message
  useEffect(() => {
    if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
  }, [selected, thread.length]);

  /* ---------- Actions (backend) ---------- */
  const send = async (texte) => {
    const t = (texte ?? draft).trim();
    if (!t || !activeSelected || sending) return;
    setSending(true);
    try {
      await envoyerMessageEnseignant({
        etudiantId: activeSelected,
        matiere: matiere || undefined,
        texte: t,
      });
      setDraft("");
      await reloadMessages();
    } catch (e) {
      console.error("envoyerMessageEnseignant:", e.message);
    } finally {
      setSending(false);
    }
  };

  const saveEdit = async () => {
    const t = editText.trim();
    if (!t || !activeSelected) return;
    try {
      await modifierMessageEnseignant(editId, t);
      setEditId(null);
      await reloadMessages();
    } catch (e) {
      console.error("modifierMessageEnseignant:", e.message);
    }
  };

  const removeMessage = async (id) => {
    try {
      await supprimerMessageEnseignant(id);
      await reloadMessages();
    } catch (e) {
      console.error("supprimerMessageEnseignant:", e.message);
    }
  };

  const removeConversation = async () => {
    if (!activeSelected) return;
    // Supprime les messages de l'enseignant dans cette conversation.
    // Les messages de l'étudiant restent (l'enseignant ne peut pas les supprimer).
    const miens = (messages[activeSelected] || []).filter((m) => m.de === "enseignant");
    await Promise.all(miens.map((m) => supprimerMessageEnseignant(m.id).catch(() => {})));
    confirmDialogRef.current?.close();
    await reloadMessages();
  };

  /* ---------- Rendu ---------- */
  if (!cls) {
    return (
      <section className="work view-enter">
        <article className="card glass">
          <h2>Messagerie</h2>
          <p className="muted">Aucune classe n&apos;est disponible pour le moment.</p>
        </article>
      </section>
    );
  }

  return (
    <section className="mt-layout view-enter">
      {/* ===== Liste des conversations ===== */}
      <aside className="mt-list glass">
        <div className="mt-list-head">
          <h2>Messagerie · {className}{groupe ? ` · ${groupe}` : ""}</h2>
          {totalUnread > 0 && <span className="mt-badge">{totalUnread} non lu{totalUnread > 1 ? "s" : ""}</span>}
        </div>

        <label className="mt-search">
          <input type="search" placeholder="Rechercher un étudiant (numéro)" aria-label="Rechercher un étudiant"
                 value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>

        <div className="mt-convs">
          {!groupe && (
            <p className="mt-none muted">Sélectionnez un groupe en haut pour afficher les étudiants.</p>
          )}
          {groupe && convs.length === 0 && (
            <p className="mt-none muted">Aucun étudiant ne correspond.</p>
          )}
          {convs.map((c) => (
            <button key={c.id} type="button"
                    className={`mt-conv ${activeSelected === c.id ? "on" : ""} ${c.unread ? "unread" : ""}`}
                    onClick={() => open(c.id)}>
              <span className="mt-avatar">{initiales(c.numero)}</span>
              <span className="mt-conv-body">
                <span className="mt-conv-top">
                  <strong>{c.numero}</strong>
                  {c.last && <time dateTime={c.last.date}>{dateCourte(c.last.date)}</time>}
                </span>
                <span className="mt-conv-last">
                  {c.last ? `${c.last.de === "enseignant" ? "Vous : " : ""}${c.last.texte}` : "Aucun message"}
                </span>
              </span>
              {c.unread > 0 && <span className="mt-unread">{c.unread}</span>}
            </button>
          ))}
        </div>
      </aside>

      {/* ===== Fil de discussion ===== */}
      <div className="mt-main glass-strong">
        {!activeSelected ? (
          <div className="mt-empty">
            <h2>Vos messages</h2>
            <p className="muted">Choisissez un étudiant dans la liste pour lire ou écrire un message.</p>
          </div>
        ) : (
          <>
            <header className="mt-main-head">
              <span className="mt-avatar">{initiales(activeStudent?.numeroEtudiant || "")}</span>
              <div className="mt-main-id">
                <strong>{activeStudent?.numeroEtudiant || `#${activeSelected}`}</strong>
                <span className="muted small">{className}{groupe ? ` · Groupe ${groupe}` : ""}</span>
              </div>
              <button type="button" className="mt-trash" aria-label="Supprimer la conversation"
                      disabled={thread.length === 0} onClick={() => confirmDialogRef.current?.showModal()}>
                <Ico d={TRASH} />
              </button>
            </header>

            <div className="mt-thread" ref={threadRef}>
              {thread.length === 0 && (
                <div className="mt-start">
                  <p className="muted">Aucun message pour l'instant. Écrivez le premier !</p>
                </div>
              )}

              {thread.map((m, i) => {
                const mine = m.de === "enseignant";
                const newDay = i === 0 || !memeJour(thread[i - 1].date, m.date);
                return (
                  <div key={m.id} className="mt-item">
                    {newDay && (
                      <div className="mt-day"><span style={{ textTransform: "capitalize" }}>{jourLong(m.date)}</span></div>
                    )}
                    <div className={`mt-b ${mine ? "me" : "them"}`}>
                      {m.matiere && <span className="mt-tag">{m.matiere}</span>}

                      {editId === m.id ? (
                        <div className="mt-edit">
                          <textarea rows={3} autoFocus value={editText} aria-label="Modifier le message"
                                    onChange={(e) => setEditText(e.target.value)} />
                          <div className="mt-edit-actions">
                            <button type="button" onClick={() => setEditId(null)}>Annuler</button>
                            <button type="button" className="ok" onClick={saveEdit}>Enregistrer</button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p>{m.texte}</p>
                          <small>{heure(m.date)}</small>
                        </>
                      )}

                      {mine && editId !== m.id && (
                        <div className="mt-actions">
                          <button type="button" aria-label="Modifier le message"
                                  onClick={() => { setEditId(m.id); setEditText(m.texte); }}>
                            <Ico d={EDIT} size={15} />
                          </button>
                          <button type="button" aria-label="Supprimer le message" onClick={() => removeMessage(m.id)}>
                            <Ico d={TRASH} size={15} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* ===== Zone d'écriture ===== */}
            <footer className="mt-composer">
              <div className="mt-chips">
                {REPONSES_RAPIDES.map((r) => (
                  <button key={r} type="button" onClick={() => send(r)} disabled={sending}>{r}</button>
                ))}
              </div>
              <form className="mt-row" onSubmit={(e) => { e.preventDefault(); send(); }}>
                <select aria-label="Matière concernée" value={matiere} onChange={(e) => setMatiere(e.target.value)}>
                  <option value="">Matière (facultatif)</option>
                  {matieres.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <textarea rows={1} placeholder="Écrire un message…" aria-label="Votre message"
                          value={draft} onChange={(e) => setDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
                          }} />
                <button type="submit" className="mt-send" aria-label="Envoyer" disabled={!draft.trim() || sending}>
                  <Ico d={SEND} />
                </button>
              </form>
            </footer>
          </>
        )}
      </div>

      {/* ===== Confirmation de suppression ===== */}
      <dialog
        ref={confirmDialogRef}
        closedby="any"
        aria-labelledby={confirmTitleId}
        className="mt-modal glass-strong"
      >
        <h3 id={confirmTitleId}>Supprimer la conversation ?</h3>
        <p className="muted">
          Vos messages échangés avec {activeStudent?.numeroEtudiant || `#${activeSelected}`} seront supprimés.
          Les messages envoyés par l&apos;étudiant restent visibles.
        </p>
        <div className="mt-modal-actions">
          <button
            type="button"
            autoFocus
            onClick={() => confirmDialogRef.current?.close()}
          >
            Annuler
          </button>
          <button type="button" className="danger" onClick={removeConversation}>
            Supprimer
          </button>
        </div>
      </dialog>
    </section>
  );
}
