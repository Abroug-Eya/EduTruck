"use strict";

/**
 * Crée la table `messages` (base etudiants_db) — messagerie étudiant ⇄ enseignant.
 *
 * - etudiantId / enseignantId : identifiants fournis par l'Authentication Service.
 *   Pas de clé étrangère (bases indépendantes), comme pour `etudiants`.
 * - expediteur : "etudiant" | "enseignant" (qui a écrit le message).
 * - lu : le destinataire a-t-il ouvert la conversation ?
 * - Une ligne = un message partagé entre les deux portails : un message écrit
 *   par l'étudiant apparaît côté enseignant et inversement.
 *
 * @type {import('sequelize-cli').Migration}
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable("messages", {
      id: {
        type: Sequelize.INTEGER,
        primaryKey: true,
        autoIncrement: true,
        allowNull: false,
      },
      etudiantId: {
        type: Sequelize.INTEGER,
        allowNull: false,
      },
      enseignantId: {
        type: Sequelize.INTEGER,
        allowNull: false,
      },
      expediteur: {
        type: Sequelize.ENUM("etudiant", "enseignant"),
        allowNull: false,
      },
      texte: {
        type: Sequelize.STRING(1000),
        allowNull: false,
      },
      matiere: {
        type: Sequelize.STRING(200),
        allowNull: true,
      },
      lu: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      createdAt: {
        type: Sequelize.DATE,
        allowNull: false,
      },
    });

    await queryInterface.addIndex("messages", ["etudiantId", "enseignantId"], {
      name: "idx_messages_conversation",
    });
    await queryInterface.addIndex("messages", ["enseignantId"], {
      name: "idx_messages_enseignant",
    });
    await queryInterface.addIndex("messages", ["lu", "expediteur"], {
      name: "idx_messages_non_lus",
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable("messages");
  },
};
