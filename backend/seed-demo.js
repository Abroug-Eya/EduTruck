#!/usr/bin/env node
"use strict";
/**
 * seed-demo.js — jeu de données de démonstration pour EduTruck (branche `news`).
 *
 * Crée un dataset cohérent sur les trois bases concernées afin que la messagerie
 * étudiant ⇄ enseignant (et le reste de l'app) soit démontrable de bout en bout :
 *
 *   1. authentication_db  — 1 admin, 1 enseignant, 2 étudiants (mots de passe bcrypt,
 *      connexion via l'UI possible).
 *   2. student_db         — dossiers étudiants (niveau/filière/spécialité/groupe,
 *      statut APPROUVE) pour que les étudiants voient leurs enseignants et que
 *      l'enseignant voie ses étudiants.
 *   3. matiere_db         — matières de la classe (SI · 1 · GLSI) + affectations
 *      enseignant↔matière (l'enseignant donne les 3 matières).
 *   4. student_db.messages — un échange d'exemple entre l'étudiant 1 et l'enseignant.
 *
 * Idempotent : re-exécutable sans dupliquer (find-or-create / upsert).
 * --reset : tronque d'abord les tables concernées (RESTART IDENTITY CASCADE).
 *
 * SÉCURITÉ : refuse de s'exécuter si la base connectée ne correspond pas au DB_NAME
 * du .env du service. N'écrit que dans les bases de dev (vérification current_database()).
 *
 * Prérequis : avoir fait `npm install` dans authentication-service, etudiants-service
 * et matiere_service, et exécuté les migrations (dont la nouvelle migration `messages`).
 *
 * Usage :
 *   node seed-demo.js            # idempotent (find-or-create)
 *   node seed-demo.js --reset    # truncate puis seed
 */

const fs = require("fs");
const path = require("path");

const BACKEND = fs.existsSync(path.join(__dirname, "authentication-service"))
  ? __dirname
  : path.join(__dirname, "backend");
const AUTH = path.join(BACKEND, "authentication-service");
const ETU = path.join(BACKEND, "etudiants-service");
const MAT = path.join(BACKEND, "matiere_service");

// bcrypt + dotenv depuis le node_modules de authentication-service
const bcrypt = require(path.join(AUTH, "node_modules", "bcrypt"));
const dotenv = require(path.join(AUTH, "node_modules", "dotenv"));

// ======================== Identifiants de démo ========================
const DEMO_PASSWORD = "Etudiant@1234"; // ≥ 8 caractères, respecte la politique
const USERS = [
  { key: "admin", email: "admin@edutruck.demo", nomUtilisateur: "admin_demo", role: "admin", nom: "Admin", prenom: "Super", departement: "Direction" },
  { key: "ens", email: "enseignant@edutruck.demo", nomUtilisateur: "enseignant_demo", role: "enseignant", nom: "Benali", prenom: "Ahmed", departement: "Informatique" },
  { key: "etu1", email: "etudiant1@edutruck.demo", nomUtilisateur: "etudiant1_demo", role: "etudiant", nom: "Trabelsi", prenom: "Sami" },
  { key: "etu2", email: "etudiant2@edutruck.demo", nomUtilisateur: "etudiant2_demo", role: "etudiant", nom: "Gharbi", prenom: "Lina" },
];

// Profil académique commun (valide selon backend/etudiants-service/src/config/classes.js)
const CLASSE = {
  niveau: "1",
  filiere: "SI",
  specialite: "Génie Logiciel et Systèmes d'Information (GLSI)",
  groupe: "1",
  anneeUniversitaire: "2025-2026",
};

const ETUDIANTS = [
  { key: "etu1", numero: "SI-2025/001" },
  { key: "etu2", numero: "SI-2025/002" },
];

const MATIERES = [
  { nom_matiere: "Algorithmique", coefficient: 3, description: "Algorithmique et structures de données" },
  { nom_matiere: "Bases de données", coefficient: 2, description: "Modélisation et SQL" },
  { nom_matiere: "Réseaux", coefficient: 2, description: "Réseaux informatiques et protocoles" },
];

// Échange d'exemple : etu1 ⇄ ens (matière Algorithmique)
const SAMPLE_MESSAGES = [
  { de: "etu1", vers: "ens", expediteur: "etudiant", texte: "Bonjour M. Benali, une question sur le TP3 d'Algorithmique (tri fusion).", matiere: "Algorithmique", lu: true },
  { de: "ens", vers: "etu1", expediteur: "enseignant", texte: "Bonjour Sami, passe me voir jeudi à 14h pour en discuter.", matiere: "Algorithmique", lu: false },
];

// ======================== Utilitaires ========================

function parseEnv(serviceRoot) {
  const p = path.join(serviceRoot, ".env");
  if (!fs.existsSync(p)) {
    throw new Error(`.env introuvable : ${p}\nCréez-le depuis .env.example du service.`);
  }
  return dotenv.parse(fs.readFileSync(p));
}

// Applique les variables DB du service sur process.env AVANT le require de sa config
// (la config Sequelize capture ces valeurs au moment du require).
function applyDbEnv(env) {
  process.env.DB_HOST = env.DB_HOST || "localhost";
  process.env.DB_PORT = String(env.DB_PORT || 5432);
  process.env.DB_NAME = env.DB_NAME;
  process.env.DB_USER = env.DB_USER;
  process.env.DB_PASSWORD = env.DB_PASSWORD;
}

async function verifyDb(seq, expected, label) {
  const [rows] = await seq.query("SELECT current_database() AS db");
  const actual = rows[0] && rows[0].db;
  if (actual !== expected) {
    throw new Error(
      `[${label}] base inattendue : attendue "${expected}", connectée à "${actual}". ` +
        "Vérifiez le .env du service (DB_HOST/DB_NAME/DB_USER).",
    );
  }
  console.log(`✓ [${label}] base vérifiée : ${actual}`);
}

// ======================== Chargement des 3 services ========================
// Chaque config est un module distinct (chemin absolu différent) -> 3 instances
// Sequelize indépendantes, chacune capturant le process.env au moment du require.

const authEnv = parseEnv(AUTH);
applyDbEnv(authEnv);
const authConfig = require(path.join(AUTH, "src", "config", "config"));
const authSeq = authConfig.sequelize || authConfig;
const Utilisateur = require(path.join(AUTH, "src", "models", "Utilisateur"));

const etuEnv = parseEnv(ETU);
applyDbEnv(etuEnv);
const etuConfig = require(path.join(ETU, "src", "config", "config"));
const etuSeq = etuConfig.sequelize || etuConfig;
const modelsEtu = require(path.join(ETU, "src", "models"));
const Etudiant = modelsEtu.Etudiant;
const Message = modelsEtu.Message;

const matEnv = parseEnv(MAT);
applyDbEnv(matEnv);
const matConfig = require(path.join(MAT, "src", "config", "config"));
const matSeq = matConfig.sequelize || matConfig;
const modelsMat = require(path.join(MAT, "src", "models"));
const Matiere = modelsMat.Matiere;
const EnseignantMatiere = modelsMat.EnseignantMatiere;

const RESET = process.argv.includes("--reset");

// ======================== Seed ========================

async function seedAuth() {
  const out = {};
  const hashed = await bcrypt.hash(DEMO_PASSWORD, 10);
  for (const u of USERS) {
    // find-or-create par email ; si l'utilisateur existe, on remet le mot de passe
    // de démo (identifiants prévisibles) et on l'active.
    let user = await Utilisateur.findOne({ where: { email: u.email } });
    if (user) {
      user.motDePasse = hashed;
      user.nom = u.nom;
      user.prenom = u.prenom;
      user.role = u.role;
      user.actif = true;
      user.doitChangerMotDePasse = false;
      if (u.departement) user.departement = u.departement;
      await user.save();
      out[u.key] = user.idUtilisateur;
    } else {
      user = await Utilisateur.create({
        nomUtilisateur: u.nomUtilisateur,
        email: u.email,
        motDePasse: hashed,
        role: u.role,
        nom: u.nom,
        prenom: u.prenom,
        departement: u.departement || null,
        actif: true,
        doitChangerMotDePasse: false,
      });
      out[u.key] = user.idUtilisateur;
    }
  }
  return out;
}

async function seedEtudiants(ids) {
  for (const e of ETUDIANTS) {
    const idUtilisateur = ids[e.key];
    const dossier = await Etudiant.findByPk(idUtilisateur);
    const values = {
      numeroEtudiant: e.numero,
      niveau: CLASSE.niveau,
      filiere: CLASSE.filiere,
      specialite: CLASSE.specialite,
      groupe: CLASSE.groupe,
      anneeUniversitaire: CLASSE.anneeUniversitaire,
      statutAcademique: "APPROUVE",
      actif: true,
    };
    if (dossier) {
      Object.assign(dossier, values);
      await dossier.save();
    } else {
      await Etudiant.create({ idUtilisateur, ...values });
    }
  }
}

async function seedMatieres(ids) {
  const ensId = ids.ens;
  const matiereIds = [];
  for (const m of MATIERES) {
    const [mat] = await Matiere.findOrCreate({
      where: {
        nom_matiere: m.nom_matiere,
        niveau: CLASSE.niveau,
        filiere: CLASSE.filiere,
        specialite: CLASSE.specialite,
      },
      defaults: {
        nom_matiere: m.nom_matiere,
        coefficient: m.coefficient,
        description: m.description,
        niveau: CLASSE.niveau,
        filiere: CLASSE.filiere,
        specialite: CLASSE.specialite,
      },
    });
    matiereIds.push(mat.id);
    await EnseignantMatiere.findOrCreate({
      where: { enseignantId: ensId, matiereId: mat.id },
      defaults: { enseignantId: ensId, matiereId: mat.id, isResponsable: true, isTP: false, isCoEnseignant: false },
    });
  }
  return matiereIds;
}

async function seedMessages(ids) {
  if (!Message) {
    console.log("⚠  Modèle Message absent (correctif messagerie non appliqué) — messages ignorés.");
    return 0;
  }
  let n = 0;
  for (const s of SAMPLE_MESSAGES) {
    const etudiantId = s.expediteur === "etudiant" ? ids[s.de] : ids[s.vers];
    const enseignantId = s.expediteur === "etudiant" ? ids[s.vers] : ids[s.de];
    if (!etudiantId || !enseignantId) continue;
    // Idempotent : n'insère que si aucun message identique n'existe.
    const existant = await Message.findOne({
      where: { etudiantId, enseignantId, expediteur: s.expediteur, texte: s.texte },
    });
    if (!existant) {
      await Message.create({
        etudiantId,
        enseignantId,
        expediteur: s.expediteur,
        texte: s.texte,
        matiere: s.matiere,
        lu: s.lu,
      });
      n++;
    }
  }
  return n;
}

async function resetAll(ids) {
  console.log("⟲  --reset : troncature des tables concernées…");
  await authSeq.query("TRUNCATE TABLE utilisateurs RESTART IDENTITY CASCADE");
  await etuSeq.query("TRUNCATE TABLE etudiants, messages RESTART IDENTITY CASCADE");
  await matSeq.query(
    "TRUNCATE TABLE matieres, enseignant_matieres, enseignant_specialites RESTART IDENTITY CASCADE",
  );
}

function printSummary(ids) {
  console.log("\n========================================");
  console.log("  EduTruck — seed de démonstration terminé");
  console.log("========================================");
  console.log("\nComptes (mot de passe : " + DEMO_PASSWORD + ")");
  console.log("  • Admin      : admin@edutruck.demo      (id " + ids.admin + ")");
  console.log("  • Enseignant  : enseignant@edutruck.demo (id " + ids.ens + ")  — donne " + MATIERES.map((m) => m.nom_matiere).join(", "));
  console.log("  • Étudiant 1  : etudiant1@edutruck.demo  (id " + ids.etu1 + ")  — n° SI-2025/001");
  console.log("  • Étudiant 2  : etudiant2@edutruck.demo  (id " + ids.etu2 + ")  — n° SI-2025/002");
  console.log("\nClasse : " + CLASSE.filiere + " · niveau " + CLASSE.niveau + " · " + CLASSE.specialite + " · groupe " + CLASSE.groupe);
  console.log("Matières : " + MATIERES.map((m) => m.nom_matiere + " (coef " + m.coefficient + ")").join(" · "));
  console.log("\nDémo messagerie : l'étudiant 1 et l'enseignant ont un échange d'exemple.");
  console.log("  → Connectez-vous en étudiant (etudiant1) puis ouvrez « Messagerie ».");
  console.log("  → Connectez-vous en enseignant, sélectionnez la classe SI1-GLSI · groupe 1, puis « Messagerie ».");
}

// ======================== main ========================

async function main() {
  console.log("EduTruck seed — démarrage");
  console.log("  authentication_db : " + authEnv.DB_NAME);
  console.log("  etudiants_db      : " + etuEnv.DB_NAME);
  console.log("  matieres_db       : " + matEnv.DB_NAME);
  console.log(RESET ? "  mode : --reset (truncate puis seed)" : "  mode : idempotent (find-or-create)");

  await authSeq.authenticate();
  await verifyDb(authSeq, authEnv.DB_NAME, "authentication");
  await etuSeq.authenticate();
  await verifyDb(etuSeq, etuEnv.DB_NAME, "etudiants");
  await matSeq.authenticate();
  await verifyDb(matSeq, matEnv.DB_NAME, "matieres");

  let ids;
  if (RESET) {
    await resetAll();
    ids = await seedAuth();
  } else {
    ids = await seedAuth();
  }

  await seedEtudiants(ids);
  await seedMatieres(ids);
  const nbMsg = await seedMessages(ids);

  printSummary(ids);
  if (nbMsg) console.log("Messages insérés : " + nbMsg);
  console.log("\n✓ Terminé.\n");
}

// Exporté pour réutilisation/test ; ne s'exécute que si invoqué directement.
module.exports = { main, seedAuth, seedEtudiants, seedMatieres, seedMessages };

if (require.main === module) {
  main()
    .catch((err) => {
      console.error("\n✗ SEED ERROR :", err.message);
      if (err.message && /Cannot find module/.test(err.message)) {
        console.error(
          "  → Un module requis est absent. Avez-vous fait `npm install` dans " +
            "authentication-service, etudiants-service et matiere_service ?",
        );
      }
      process.exitCode = 1;
    })
    .finally(async () => {
      try { await authSeq.close(); } catch {}
      try { await etuSeq.close(); } catch {}
      try { await matSeq.close(); } catch {}
    });
}
