const { DataTypes } = require("sequelize");
const sequelize = require("../config/config");

// Messagerie étudiant ⇄ enseignant.
//
// Les deux contreparties sont identifiées par leur idUtilisateur (fourni par
// l'Authentication Service). Aucune clé étrangère : les bases des microservices
// sont indépendantes, comme pour la table `etudiants`.
//
// Une ligne = un message dans une conversation (etudiantId, enseignantId).
// `expediteur` indique qui a écrit ("etudiant" | "enseignant") ; `lu` indique
// si le destinataire l'a lu. C'est ce shared store qui relie les deux portails :
// un message écrit par l'étudiant apparaît côté enseignant et inversement.
const Message = sequelize.define(
  "Message",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    etudiantId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: {
        isInt: { msg: "L'identifiant étudiant doit être un entier." },
        min: { args: [1], msg: "L'identifiant étudiant doit être positif." },
      },
    },

    enseignantId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: {
        isInt: { msg: "L'identifiant enseignant doit être un entier." },
        min: { args: [1], msg: "L'identifiant enseignant doit être positif." },
      },
    },

    expediteur: {
      type: DataTypes.ENUM("etudiant", "enseignant"),
      allowNull: false,
    },

    texte: {
      type: DataTypes.STRING(1000),
      allowNull: false,
      validate: {
        notEmpty: { msg: "Le texte du message est obligatoire." },
        len: {
          args: [1, 1000],
          msg: "Le texte du message ne doit pas dépasser 1000 caractères.",
        },
      },
    },

    matiere: {
      type: DataTypes.STRING(200),
      allowNull: true,
    },

    lu: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
  },
  {
    tableName: "messages",
    timestamps: true,
    updatedAt: false,
    indexes: [
      // Conversation = (etudiantId, enseignantId). Index couvrant pour les lectures.
      { name: "idx_messages_conversation", fields: ["etudiantId", "enseignantId"] },
      // Conversations d'un enseignant (tous ses étudiants).
      { name: "idx_messages_enseignant", fields: ["enseignantId"] },
      // Messages non lus d'un destinataire (badge de notifications).
      { name: "idx_messages_non_lus", fields: ["lu", "expediteur"] },
    ],
  },
);

module.exports = Message;
