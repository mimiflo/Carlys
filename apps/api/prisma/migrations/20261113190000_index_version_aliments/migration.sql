-- La version de la table d'aliments en service (`FoodsRepository.currentVersion` :
-- le `sourceVersion` de l'aliment non retiré le plus récemment mis à jour) se
-- relit à CHAQUE recherche d'aliment et à chaque fiche. Sans index, c'est un
-- tri des ~3 200 lignes de CIQUAL : 1 ms, le premier coût SQL de la nutrition
-- au banc de charge (docs/deployment/capacite.md). L'index se parcourt à
-- rebours et s'arrête au premier aliment non retiré.
CREATE INDEX "Food_updatedAt_idx" ON "Food"("updatedAt" DESC);
