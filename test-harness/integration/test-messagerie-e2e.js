// E2E — Messagerie étudiant ⇄ enseignant (shared backend store).
//
// Vérifie le correctif : un message écrit par l'étudiant apparaît côté enseignant
// et inversement (plus d'isolément localStorage par portail).
//
// Comme test-e2e.js : utilise shared/lib.js, seed-auth.js, TRUNCATE les tables de
// test, démarre auth + etudiants. SANDBOX ONLY.
const L = require("../shared/lib");
const { check, section, tok, call, arr } = L;

(async () => {
  // ---------- setup ----------
  const ids = JSON.parse(
    L.execSync(
      `node "${require("path").join(__dirname, "..", "test_auth_service", "seed-auth.js")}"`,
    )
      .toString()
      .trim()
      .split("\n")
      .pop(),
  );
  const { etu, ens, admin } = ids;
  const edb = L.pg("etudiants_test_db");
  await edb.connect();
  const adb = L.pg("authentication_test_db");
  await adb.connect();

  // La table `messages` vient de la nouvelle migration. On la crée si absente
  // (rend le test autonome même si les migrations n'ont pas été rejouées).
  await edb.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      "etudiantId" INTEGER NOT NULL,
      "enseignantId" INTEGER NOT NULL,
      expediteur TEXT NOT NULL,
      texte TEXT NOT NULL,
      matiere TEXT,
      lu BOOLEAN NOT NULL DEFAULT FALSE,
      "createdAt" TIMESTAMP NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS "idx_messages_conversation" ON messages ("etudiantId", "enseignantId");
    CREATE INDEX IF NOT EXISTS "idx_messages_enseignant" ON messages ("enseignantId");
    CREATE INDEX IF NOT EXISTS "idx_messages_non_lus" ON messages (lu, expediteur);
  `);
  await edb.query("TRUNCATE TABLE messages RESTART IDENTITY");

  L.start("auth", L.A, { PORT: "3002" });
  L.start("etu", L.E, { PORT: "3006" });
  check("auth service up", await L.waitPort(3002, "/soap/auth?wsdl"));
  check("etudiants service up", await L.waitPort(3006, "/health"));

  const c = await L.client("http://localhost:3006/soap/etudiants?wsdl");
  const desc = c.describe().EtudiantsService.EtudiantsServicePort;
  const MSG_OPS = [
    "envoyerMessageEtudiant",
    "listerConversationsEtudiant",
    "marquerMessagesLusEtudiant",
    "supprimerMessageEtudiant",
    "modifierMessageEtudiant",
    "envoyerMessageEnseignant",
    "listerConversationsEnseignant",
    "marquerMessagesLusEnseignant",
    "supprimerMessageEnseignant",
    "modifierMessageEnseignant",
  ];
  for (const op of MSG_OPS) {
    check(`WSDL exposes ${op}`, Object.prototype.hasOwnProperty.call(desc, op), op);
  }

  const ETU = tok(etu, "etudiant");
  const ENS = tok(ens, "enseignant");
  const ADMIN = tok(admin, "admin");

  // ---------- 1. Student -> Teacher delivery ----------
  section("Student sends -> Teacher receives (shared store)");
  let r = await call(c, "envoyerMessageEtudiant", {
    jeton: ETU,
    enseignantId: String(ens),
    matiere: "Algorithmique",
    texte: "Bonjour M., question sur le TP3.",
  });
  check(
    "envoyerMessageEtudiant success",
    r.success === true && r.code === "OK" && r.messageObjet,
    r,
  );
  check(
    "message persisted with expediteur=etudiant, lu=false",
    r.messageObjet.etudiantId === etu &&
      r.messageObjet.enseignantId === ens &&
      r.messageObjet.expediteur === "etudiant" &&
      r.messageObjet.lu === false &&
      r.messageObjet.texte === "Bonjour M., question sur le TP3.",
    r.messageObjet,
  );

  // Teacher lists conversations -> must see the student's message.
  r = await call(c, "listerConversationsEnseignant", { jeton: ENS });
  check(
    "listerConversationsEnseignant success",
    r.success === true && r.code === "OK",
    r,
  );
  const ensConvs = JSON.parse(r.conversationsJson || "[]");
  const ensConv = ensConvs.find((x) => Number(x.etudiantId) === etu);
  check(
    "teacher sees the conversation with the student",
    !!ensConv && ensConv.messages.length === 1,
    ensConvs,
  );
  check(
    "teacher sees the student's message (expediteur=etudiant, unread)",
    ensConv &&
      ensConv.messages[0].texte === "Bonjour M., question sur le TP3." &&
      ensConv.messages[0].expediteur === "etudiant" &&
      ensConv.messages[0].lu === false &&
      ensConv.nonLus === 1,
    ensConv,
  );
  check(
    "teacher conversation enriched with academic dossier (numeroEtudiant field present)",
    ensConv && Object.prototype.hasOwnProperty.call(ensConv, "numeroEtudiant"),
    ensConv,
  );

  // ---------- 2. Teacher -> Student delivery ----------
  section("Teacher replies -> Student receives");
  r = await call(c, "envoyerMessageEnseignant", {
    jeton: ENS,
    etudiantId: String(etu),
    matiere: "Algorithmique",
    texte: "Bonjour, passe me voir jeudi.",
  });
  check(
    "envoyerMessageEnseignant success",
    r.success === true && r.code === "OK" && r.messageObjet,
    r,
  );
  check(
    "reply persisted with expediteur=enseignant, lu=false",
    r.messageObjet.expediteur === "enseignant" && r.messageObjet.lu === false,
    r.messageObjet,
  );

  // Student lists conversations -> must see the teacher's reply.
  r = await call(c, "listerConversationsEtudiant", { jeton: ETU });
  check("listerConversationsEtudiant success", r.success === true, r);
  const etuConvs = JSON.parse(r.conversationsJson || "[]");
  const etuConv = etuConvs.find((x) => Number(x.enseignantId) === ens);
  check(
    "student sees the conversation with the teacher",
    !!etuConv && etuConv.messages.length === 2,
    etuConvs,
  );
  check(
    "student sees teacher's reply (expediteur=enseignant, unread=1)",
    etuConv &&
      etuConv.messages.some(
        (m) =>
          m.expediteur === "enseignant" &&
          m.texte === "Bonjour, passe me voir jeudi.",
      ) &&
      etuConv.nonLus === 1,
    etuConv,
  );

  // ---------- 3. Mark as read ----------
  section("Mark as read crosses accounts correctly");
  r = await call(c, "marquerMessagesLusEtudiant", {
    jeton: ETU,
    enseignantId: String(ens),
  });
  check("marquerMessagesLusEtudiant success", r.success === true, r);

  r = await call(c, "listerConversationsEtudiant", { jeton: ETU });
  const etuConv2 = JSON.parse(r.conversationsJson || "[]").find(
    (x) => Number(x.enseignantId) === ens,
  );
  check(
    "student: teacher messages now read (nonLus=0)",
    etuConv2 && etuConv2.nonLus === 0,
    etuConv2,
  );

  // Teacher marks the student's messages as read.
  r = await call(c, "marquerMessagesLusEnseignant", {
    jeton: ENS,
    etudiantId: String(etu),
  });
  check("marquerMessagesLusEnseignant success", r.success === true, r);
  r = await call(c, "listerConversationsEnseignant", { jeton: ENS });
  const ensConv2 = JSON.parse(r.conversationsJson || "[]").find(
    (x) => Number(x.etudiantId) === etu,
  );
  check(
    "teacher: student messages now read (nonLus=0)",
    ensConv2 && ensConv2.nonLus === 0,
    ensConv2,
  );

  // ---------- 4. Edit & delete own message ----------
  section("Edit / delete own message (author only)");
  // Student edits their own first message.
  const etuMsgId = etuConv2.messages.find((m) => m.expediteur === "etudiant").id;
  r = await call(c, "modifierMessageEtudiant", {
    jeton: ETU,
    messageId: String(etuMsgId),
    texte: "Bonjour M., question sur le TP3 (édité).",
  });
  check(
    "modifierMessageEtudiant success + texte updated",
    r.success === true && r.messageObjet.texte.includes("édité"),
    r,
  );

  // Teacher CANNOT edit the student's message.
  r = await call(c, "modifierMessageEnseignant", {
    jeton: ENS,
    messageId: String(etuMsgId),
    texte: "tentative enseignant",
  });
  check(
    "teacher cannot edit student's message -> INTROUVABLE",
    r.success === false && r.code === "INTROUVABLE",
    r,
  );

  // Student deletes their own message.
  r = await call(c, "supprimerMessageEtudiant", {
    jeton: ETU,
    messageId: String(etuMsgId),
  });
  check("supprimerMessageEtudiant success", r.success === true, r);

  // Teacher cannot delete the student's (already deleted) message.
  r = await call(c, "supprimerMessageEnseignant", {
    jeton: ENS,
    messageId: String(etuMsgId),
  });
  check(
    "teacher cannot delete student's message -> INTROUVABLE",
    r.success === false && r.code === "INTROUVABLE",
    r,
  );

  // ---------- 5. Authorization matrix ----------
  section("Authorization: role isolation");
  // Teacher cannot call student operations.
  for (const [op, args] of [
    ["envoyerMessageEtudiant", { enseignantId: String(ens), texte: "x" }],
    ["listerConversationsEtudiant", {}],
    ["marquerMessagesLusEtudiant", { enseignantId: String(ens) }],
  ]) {
    const x = await call(c, op, { jeton: ENS, ...args });
    check(`teacher denied on ${op} -> NON_AUTORISE`, x.success === false && x.code === "NON_AUTORISE", x);
  }
  // Student cannot call teacher operations.
  for (const [op, args] of [
    ["envoyerMessageEnseignant", { etudiantId: String(etu), texte: "x" }],
    ["listerConversationsEnseignant", {}],
    ["marquerMessagesLusEnseignant", { etudiantId: String(etu) }],
  ]) {
    const x = await call(c, op, { jeton: ETU, ...args });
    check(`student denied on ${op} -> NON_AUTORISE`, x.success === false && x.code === "NON_AUTORISE", x);
  }
  // Admin cannot impersonate messaging (no admin role allowed).
  const ad = await call(c, "listerConversationsEtudiant", { jeton: ADMIN });
  check(
    "admin denied on listerConversationsEtudiant -> NON_AUTORISE",
    ad.success === false && ad.code === "NON_AUTORISE",
    ad,
  );

  // ---------- 6. Invalid input ----------
  section("Input validation");
  r = await call(c, "envoyerMessageEtudiant", {
    jeton: ETU,
    enseignantId: String(ens),
    texte: "   ",
  });
  check("empty texte rejected -> DONNEES_INVALIDES", r.success === false && r.code === "DONNEES_INVALIDES", r);
  r = await call(c, "envoyerMessageEtudiant", {
    jeton: ETU,
    enseignantId: "abc",
    texte: "x",
  });
  check("non-numeric enseignantId rejected", r.success === false && r.code === "DONNEES_INVALIDES", r);
  r = await call(c, "envoyerMessageEtudiant", {
    jeton: ETU,
    enseignantId: String(ens),
    texte: "x".repeat(1001),
  });
  check("texte > 1000 chars rejected", r.success === false && r.code === "DONNEES_INVALIDES", r);

  // ---------- 7. No localStorage leak: persistence is the DB ----------
  section("Persistence is the shared DB, not localStorage");
  const dbCount = Number(
    (await edb.query("select count(*) from messages")).rows[0].count,
  );
  check(
    "messages persisted in etudiants_db (shared store)",
    dbCount >= 2, // at least the teacher reply + any surviving message
    dbCount,
  );

  // ---------- 8. Fail closed when auth is down ----------
  section("Authentication down -> fail closed");
  await L.stop("auth");
  const downOps = [
    ["envoyerMessageEtudiant", { enseignantId: String(ens), texte: "x" }],
    ["listerConversationsEtudiant", {}],
    ["listerConversationsEnseignant", {}],
  ];
  for (const [op, args] of downOps) {
    const x = await call(c, op, { jeton: ETU, ...args });
    check(
      `auth DOWN: ${op} -> ERREUR, no data`,
      x.success === false && x.code === "ERREUR" && !x.messageObjet && !x.conversationsJson,
      x,
    );
  }
  L.start("auth", L.A, { PORT: "3002" });
  check("auth back up", await L.waitPort(3002, "/soap/auth?wsdl"));
  const rec = await call(c, "listerConversationsEtudiant", { jeton: ETU });
  check(
    "service recovers once auth is back",
    rec.success === true,
    rec,
  );

  await edb.end();
  await adb.end();
  await L.stopAll();
  process.exit(L.summary() ? 1 : 0);
})().catch(async (e) => {
  console.error("HARNESS ERROR", e);
  await L.stopAll();
  process.exit(2);
});
