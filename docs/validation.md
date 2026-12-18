# Vérification numérique et domaine d’emploi

## Ce que calcule Sylva

La porte mesure 820 × 2 040 mm. Trois segments de charnière immobilisent des nœuds du plan moyen. Une butée unilatérale représente le dormant. La scène `panel` utilise un panneau distinct de 380 × 520 mm, encastré sur ses quatre bords. La densité par défaut vaut 450 kg/m³. Les corps d’essai sont guidés en translation selon z. La gravité et les défauts naturels du bois ne sont pas modélisés.

Les éléments hexaédriques à huit nœuds utilisent un gradient au centre et des modes de stabilisation. La loi de bois orthotrope distingue les directions radiale, longitudinale et tangentielle. Elle inclut une compression irréversible, trois branches de relaxation et un terme de vitesse de déformation. Les paramètres sont dans [material.hpp](../include/sylva/material.hpp).

Une interface activée peut encore reprendre des efforts. Les nœuds se dédoublent quand la connectivité locale le permet. Une face est comptée comme séparée quand ses quatre points d’intégration ont perdu leur cohésion. La masse détachée correspond à la masse hors de la plus grande composante connectée. Une fissure peut donc traverser plusieurs faces sans isoler de fragment.

Les fragments se recontactent par pénalisation à partir de sommets et de centres de faces. Si un point est déjà en recouvrement lors de la séparation, le ressort résiste à la compression supplémentaire. Le décalage se réduit au déchargement et disparaît à la sortie. Cet échantillonnage peut manquer des contacts et autoriser une interpénétration locale.

Le bilan additionne les énergies cinétiques, élastiques, de stabilisation, de cohésion et de contact ainsi que le travail dissipé par écrasement, relaxation, rupture, frottement et amortissement. L’écart maximal vaut `max |E(t) − E(0)| / E(0)` pour une énergie initiale non nulle. `minJ` surveille le déterminant du gradient de déformation au centre des éléments. Cette vérification ne garantit pas la qualité géométrique en tout point.

## Résultats de la démo

Calculs en double précision, GCC 9.4 en mode Release avec optimisations natives, maillage de niveau 1, facteur CFL de 0,48 et 91 images par essai. Les valeurs sont des sorties de simulation. Le compilateur, les options flottantes et la machine peuvent modifier la séquence des ruptures.

| Scène | Éléments | Réaction maximale (kN) | Écart maximal du bilan (%) | J minimal | Faces séparées à la fin |
| --- | ---: | ---: | ---: | ---: | ---: |
| panel | 2 464 | 8,211 | 0,1319 | 0,983 | 509 |
| slam | 3 200 | 25,277 | 0,0016 | 0,998 | 0 |
| pad | 5 760 | 7,086 | 0,0018 | 0,995 | 0 |
| dent | 10 488 | 4,040 | 0,0119 | 0,547 | 0 |
| punch | 5 760 | 22,002 | 0,0078 | 0,914 | 269 |
| wedge | 6 880 | 10,586 | 0,0113 | 0,951 | 18 |

## Sensibilité du panneau mince

```bash
python3 tools/study.py panel --levels 0 1
```

Chaque ligne correspond à 6 ms simulées. Les résultats détaillés sont écrits dans `runs/refinement/panel.csv`. Le script compare le même chargement à deux pas de temps par grille.

| Éléments | Pas (µs) | Pic (kN) | Sonde finale (mm) | Rupture (J) | Masse détachée (g) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 448 | 1,562 | 8,590 | −123,60 | 23,47 | 18,66 |
| 448 | 0,781 | 7,755 | −83,35 | 34,51 | 23,32 |
| 2 464 | 0,861 | 8,211 | −52,57 | 40,16 | 6,50 |
| 2 464 | 0,431 | 8,218 | −48,74 | 40,10 | 13,01 |

Sur la grille de 2 464 éléments, diviser le pas par deux change le pic de 0,08 % et l’énergie de rupture de 0,16 %. La masse détachée double. La convergence spatiale de la fragmentation reste à établir. Les fissures suivent les faces du maillage. Interpréter la forme et la masse des débris comme des indications qualitatives. Un bilan énergétique serré ne suffit pas à démontrer la fidélité physique du modèle.

## Comparaisons sur éprouvettes

```bash
python3 tools/fit.py
python3 tools/validate.py --exe build/wood --out runs/calibration
```

Le premier script recalcule les ajustements sans modifier les paramètres du moteur. Le second produit `metrics.json`, des courbes et des matrices de rigidité. Les essais suivants emploient des propriétés propres aux éprouvettes. Ils ne valident pas directement les impacts de la démo.

- **Compression transversale.** [Adibaskoro, Sołowski et Hostikka, Aalto University, Zenodo v3](https://zenodo.org/records/5721130). Le fichier `data/aalto.csv` reprend trois courbes force-déplacement rééchantillonnées tous les 0,05 mm. La loi `Wood::coupon()` a été ajustée sur la première éprouvette jusqu’à 12 mm. Sur cet intervalle, les écarts quadratiques moyens (RMSE) en contrainte valent 0,0147, 0,0363 et 0,0315 MPa. Sur 0 à 19,95 mm, le travail est surestimé de 6,16 à 6,38 %. Pour régénérer les données à partir du classeur original, installer `openpyxl` et lancer `python3 tools/fit.py --xlsx "Load-Disp History.xlsx"`.
- **Plaque en console.** [Ducceschi et coll., Applied Acoustics 220, tableaux 11 à 14](https://cris.unibo.it/retrieve/061f7404-0b19-49e6-bb29-ed170cb167b1/1-s2.0-S0003682X24001002-main.pdf#page=12). L’assemblage Python utilise la tangente de l’élément C++ au repos. Sur les six fréquences de flexion, l’écart relatif absolu moyen passe de 3,19 % pour 6 × 12 × 1 éléments à 1,33 % pour 24 × 48 × 4. Les constantes du matériau sont issues de l’identification sur la plaque.
- **Amortissement.** [Merhar et Moutou Pitti, Forests 16, 1055](https://www.mdpi.com/1999-4907/16/7/1055). Les deux poids rapides sont ajustés sur les six valeurs à 76 % d’humidité relative. L’écart quadratique moyen (RMSE) sur le taux d’amortissement vaut 0,000339 à 76 % et 0,001481 sur la série à 44 %. Le modèle n’adapte pas ses propriétés à l’humidité.
- **Ouverture d’une double poutre en porte-à-faux (DCB).** Le calcul quasi statique utilise la loi cohésive exportée et un solveur séparé du calcul transitoire. Les pics des trois maillages valent 117,06, 116,69 et 116,61 N. Ce contrôle mesure la sensibilité numérique, sans référence expérimentale de rupture associée.

## Fendage à la hache

Le mode **Hache** calcule le coup dans le navigateur, en JavaScript, dans un Web Worker (`viewer/split/`).

### Modèle

- **Bois.** Les sources `law.js` et `hex8.js` portent `material.cpp` et `hex.cpp`. Au moment du portage, l’écart relatif maximal avec le C++ valait 4 × 10⁻¹³ sur un cas qui écrase, relaxe et rompt une interface. Le noyau rapide `kernel.js` est vérifié contre ce portage à chaque `npm run check` (écart de 2 × 10⁻¹⁶). L’épicéa garde les paramètres du moteur : 450 kg/m³, E_L = 12 GPa, E_R = 0,83 GPa, E_T = 0,55 GPa, traction transverse de 2,75 MPa (R) et 3,28 MPa (T), G_I = 240 J/m².
- **Bûche.** Des hexaèdres sont alignés sur le plan de la lame. Le maillage est raffiné près de ce plan et vers la face frappée. Une cellule est retenue si son centre est dans le cercle. L’orthotropie est cylindrique : R part du cœur, T est tangentielle et L suit l’axe. L’écorce lissée n’existe qu’à l’affichage. Le calcul voit un contour en escalier.
- **Fissures.** Les interfaces cohésives sont extrinsèques, avec dédoublement des nœuds, comme dans le moteur. Une maille de 4 à 12 mm ne résout pas la zone cohésive de l’épicéa fendu le long du fil, de l’ordre de 1 à 3 cm. Le critère en contrainte moyenne sous-estime alors fortement la contrainte en pointe. Au premier essai, la fissure s’arrêtait à 2 ou 3 cm alors qu’un calcul de poutres prévoit la rupture complète. Le front avance donc aussi selon le taux de restitution d’énergie, mesuré par fermeture virtuelle de fissure (VCCT : Rybicki et Kanninen, 1977 ; Krueger, Appl. Mech. Rev. 57, 2004). La force qui retient chaque nœud du front et l’ouverture d’une maille en arrière, corrigée de la différence de taille, donnent G_I, G_II et G_III. La face s’ouvre quand le critère mixte de Wu (1967) est atteint : √(G_I/G_Ic) + G_II/G_IIc + G_III/G_IIIc ≥ 1. Elle devient alors cohésive, et l’énergie de rupture reste dissipée par la loi d’interface. Quand le front atteint une surface libre et que les points d’intégration en retrait sont rompus, le ligament restant, de surface nulle, est séparé.
- **Hache.** La tête est un coin rigide de 2 kg par défaut, à deux translations (x, z). Son tranchant arrondi mesure 0,3 mm de rayon, son angle va par défaut à 40°, comme une hache à fendre, et sa largeur est plafonnée à 50 mm. Le contact par pénalisation est amorti, avec frottement de Coulomb (μ = 0,25 acier-bois). Un tranchant de 0,3 mm ne peut pas être maillé. Les faces du plan de lame s’ouvrent donc quand l’arête les atteint. Deux mécanismes compensent :
  - les lèvres ne touchent alors que la joue de leur côté, sans saut d’énergie ;
  - là où la fissure n’a pas devancé l’arête, celle-ci écrase le bois de bout sur sa largeur projetée 2r·cos(α/2), à la contrainte d’écrasement longitudinale. C’est le terme d’arête des modèles de coupe (Atkins, *The Science and Engineering of Cutting*, 2009), appliqué comme une impulsion dissipative entre la tête et le bois.
- **Pas de temps.** Le pas stable est estimé par itération de puissance sur la plus grande valeur propre du système, cellules, interfaces et nœuds compris : Δt = 0,6 × 2/√λ. L’ancienne borne par cellule était deux fois plus prudente. Les paires de cellules voisines par une face sont exclues de la recherche de collisions, puisque leur contact est déjà traité par l’interface. Le coup par défaut est environ deux fois plus rapide, et les résultats restent à moins de 3 % (tableau ci-dessous).
- **Billot.** Appui unilatéral par pénalisation, avec frottement de 0,5. Sous 2 mm, il arrête la tête et absorbe son énergie, comptée dans « billot ».
- **Après la rupture.** Le calcul continue 1,5 ms. Chaque morceau devient ensuite un corps rigide (masse, inertie, vitesse et rotation tirées des nœuds) qui tombe sur le billot ou au sol. Les contacts entre morceaux et avec la hache sont ignorés pendant la chute.

### Vérifications

`(cd viewer && node split-check.mjs)` contrôle :

- la parité du noyau ;
- le bilan du coup par défaut ;
- la rupture par défaut et l’absence de rupture à 4 m/s.

L’option `--full` ajoute les deux tableaux suivants. Coup de 2 kg à 9,6 m/s (92 J) sur une bûche d’épicéa de 18 × 25 cm, lame au cœur :

| Maillage | Cellules | Tranchant 40° | Pénétration | Fissuration | Écrasement | Frottement | Écart du bilan |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Rapide | 1 320 | fendue à 1,69 ms | 7,7 mm | 10,3 J | 17,8 J | 41,4 J | −0,09 J |
| Fine | 2 688 | fendue à 2,33 ms | 7,2 mm | 12,3 J | 25,3 J | 40,7 J | −0,41 J |
| Très fine | 5 880 | fendue à 2,44 ms | 9,0 mm | 12,5 J | 30,6 J | 39,6 J | −0,24 J |

L’énergie de fissuration approche G_I × surface du plan, soit 240 J/m² × 0,045 m² = 10,8 J. Le frottement prend un peu moins de la moitié du travail. Pour un coin de demi-angle α avec frottement μ, la part théorique vaut μ cos α / (sin α + μ cos α) : 39 % à 40° et 48 % à 30°.

Le coup est proche du seuil de fendage. À 30°, la bûche se fend avec les maillages Rapide et Fine mais pas avec le maillage Très fin. Dans ce dernier cas, la fissure s’arrête à environ 50 cm², le bois des lèvres s’écrase davantage et la hache est repoussée. L’issue d’un coup près du seuil dépend donc encore du maillage. L’écrasement augmente avec la finesse, car le maillage résout mieux l’enfoncement local sous les joues.

### Comparaison expérimentale

Warguła et coll. ont enfoncé une lame dans des cubes de 20 mm de pin sylvestre, à 8,7 % d’humidité et 450 kg/m³ (Eur. J. Wood Prod. 80, 2022, doi:10.1007/s00107-022-01878-4). La lame mesure 20 mm de long et 10 mm d’épaisseur. Elle attaque le bois de bout dans le sens des fibres. Le plan de fendage est radial (cas C) ou tangentiel (cas D). Le calcul reprend cette géométrie avec l’épicéa du moteur, une maille de 2 mm, un rayon d’arête de 0,1 mm et μ = 0,25 comme dans l’article, à 1 m/s au lieu de 0,02 mm/s (une onde traverse le cube en 4 µs).

| Angle | Cas | Modèle | Mesure (lue sur les figures) |
| --- | --- | ---: | ---: |
| 30° | C | 389 N | environ 720 N |
| 30° | D | 369 N | environ 620 N |
| 60° | C | 785 N | environ 900 N |
| 60° | D | 739 N | environ 900 N |

Les tendances sont reproduites : l’effort croît avec l’angle et le cas C dépasse légèrement le cas D. Les éprouvettes se fendent en deux. Le modèle sous-estime l’effort de 13 à 46 %, surtout pour la lame fine. L’essentiel de l’écart concerne la montée en effort avant la rupture : le modèle atteint son pic vers 2,2 à 2,5 mm, l’essai vers 1,5 à 1,8 mm. Plusieurs causes sont possibles, sans hiérarchie établie :

- le pin sec est plus résistant que l’épicéa à 12 % du moteur ;
- l’arête réelle est inconnue ;
- un cube de 10 mailles de côté est grossier ;
- le contact lame-bois est simplifié.

Aucun paramètre n’a été recalé sur ces essais.

### Limites

- La fissure principale suit un plan du maillage, celui de la lame. Les autres fissures suivent les faces des cellules. La bûche est homogène, sans nœuds, gerces de séchage, ni gradient d’humidité ou de bois de cœur. Une bûche réelle fendue de séchage cède plus facilement.
- La tête ne tourne pas et ne subit ni manche ni poignet. Son profil est un coin plan, plafonné en largeur, sans joues bombées.
- Le billot est un appui pénalisé, faiblement amorti, sans propagation d’ondes. La chute des morceaux est un calcul de corps rigides simplifié.
- Les valeurs sont des sorties de simulation. Elles aident à comparer des réglages, pas à certifier un outil.

## Abattage

Le mode **Abattage** reprend le noyau du fendage (`viewer/split/fell.js`, `fell-worker.js`). La lame attaque le tronc en travers des fibres.

### Modèle

- **Tronc.** C’est un cylindre de 18 cm de diamètre par défaut et de 50 cm de haut, encastré à ses deux extrémités. Le maillage est raffiné près de la zone de coupe, entre 18 et 32 cm de haut. Les plans de coupe sont des plans de faces horizontaux, tous les 10 mm. Le niveau Rapide compte environ 8 000 cellules, avec un pas de temps voisin de 1,1 µs.
- **Bois vert.** L’épicéa du moteur est à 12 % d’humidité. Les rapports bois vert / bois à 12 % du *Wood Handbook* (FPL-GTR-282, 2021, tableau 5-3) donnent 750 kg/m³ avec l’eau libre, des rigidités × 0,79, un écrasement × 0,48 et des résistances en traction × 0,65 (transverse) et × 0,8 (long).
- **Hache.** La tête est un coin rigide à deux translations, dans un repère tourné : le tranchant est horizontal, la tête avance vers le cœur et peut glisser verticalement. Hache d’abattage par défaut : 1,6 kg, tranchant de 25°, 90 mm, rayon d’arête de 0,3 mm. Le terme d’arête d’Atkins utilise ici l’écrasement transverse, puisque l’arête coupe les fibres de travers. Le poids de la tête est appliqué.
- **Retrait.** Il passe par une force imposée sur la tête, opposée à l’avance. La force nécessaire est estimée à partir des efforts de contact : Σ N (n·b + μ √(1 − (n·b)²)), plus le poids.
- **Perte de matière.** Les morceaux qui ne tiennent plus à aucun nœud encastré deviennent des copeaux. Leurs cellules sont retirées du calcul par érosion, et leurs énergies sont comptées dans « matière enlevée ». Entre deux coups, un amortissement cinétique (Cundall) ramène le bois au repos ; l’énergie retirée est comptée dans « retour au repos ».
- **Chute.** Pour chaque plan, la section restante est traitée comme une charnière plastique. Le côté de chute travaille à l’écrasement longitudinal, l’autre à la traction longitudinale, et l’axe neutre équilibre le poids. L’arbre tombe quand le moment de son poids, excentré par l’inclinaison et le centre de gravité, dépasse le moment plastique. Sans inclinaison, ce moment est nul : l’arbre tombe quand la section restante ne peut plus équilibrer le poids, appliqué dans l’axe du tronc (section écrasée, ou trop en arrière de l’axe). L’arbre affiché est un corps rigide qui pivote sur la charnière ; un arbre droit part d’un écart de 0,3°.

### Résultats

Calculs en Node, niveau Rapide, tronc de 20 cm, épicéa vert, hache d’abattage, μ = 0,4, coups répétés dans la même entaille. Les coups à 14 m/s précèdent les dernières corrections du contact :

| Vitesse | Énergie | Coup 1 | Coup 2 | Coup 3 | Vitesse de rejet |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 8 m/s | 51 J | 11,5 mm | 16,4 mm | | 1,3 à 2,4 m/s |
| 11 m/s | 97 J | 16,9 mm | 26,5 mm | 36,0 mm | 2,3 à 2,8 m/s |
| 14 m/s | 157 J | 23,4 mm | 38,6 mm | 51,3 mm | 3,1 m/s |

Le niveau Fin donne 25,5 mm au premier coup à 14 m/s, avec un rejet de 2,5 m/s. Avec μ = 0,6, la hache est encore rejetée, à 2,8 m/s.

**La hache n’est pas retenue dans l’entaille à cette résolution.** Les lèvres comprimées la repoussent après chaque coup, avec 3 à 8 % de l’énergie du coup. Une hache réelle se plante souvent. L’explication la plus probable est numérique : une maille de 10 mm le long du fil ne représente pas la fine couche de bois écrasé qui serre les joues. Le bois des lèvres se cisaille plastiquement avec la tête au lieu de la serrer. Le rejet diminue quand le maillage est affiné, mais ne disparaît pas au niveau Fin. Le cas planté reste géré par le calcul et l’interface (retrait par la force).

Le bilan d’énergie reste à moins de 0,6 J sur ces coups, et à 0,22 J après trois coups dans une entaille puis un quatrième 3 cm plus haut. Une lèvre d’une ancienne entaille, refermée de l’autre côté du plan de la lame, est prise au plan ; sa normale suit le gradient de cette distance, sinon la tête gagnait jusqu’à 7 J en la frôlant. Les copeaux font la taille d’une cellule (1 à 3 g), car la rupture suit les faces du maillage. Deux entailles à 25 et 28 cm libèrent 64 g en quatre coups.

### Calcul sur la carte graphique

`viewer/split/gpu.js` et `gpu-shader.js` font tourner le même modèle en WebGPU, en simple précision. La carte calcule les étapes : cellules, fissures, critères d’ouverture, contact et mouvement de la tête. Quand une face doit s’ouvrir (50 à 160 fois par coup, sur environ 4 500 étapes), elle se fige et `log.js` modifie le maillage sur le processeur. Le calcul des cellules seul s’écarte de la double précision de 0,0001 % après 200 étapes.

Différences avec le calcul sur processeur :

- intégration saute-mouton au lieu de kick-drift-kick ;
- frottement entre lèvres résolu en parallèle, avec une impulsion plafonnée par point ;
- pas de contact entre un éclat détaché et le bois au-delà de la face qu’il a quittée ;
- un éclat libre sans aucun effort pendant 50 µs sort du modèle et vole en corps rigide ; écrasé à moins de 45 % de son volume, il est retiré ;
- la fin du coup est jugée sur le serrage du bois resté debout, sans les éclats posés sur la lame ;
- retour au repos par amortissement visqueux.

Tronc de 20 cm, niveau Rapide, profondeur de chaque coup dans la même entaille :

| Vitesse | Carte graphique | Processeur |
| ---: | ---: | ---: |
| 8 m/s | 11,7 ; 18,4 mm | 11,5 ; 16,4 mm |
| 11 m/s | 17,5 ; 29,3 ; 40,8 mm | 16,9 ; 26,5 ; 36,0 mm |
| 14 m/s | 23,7 mm | 23,4 mm |

Le premier coup concorde à 4 % près. Les coups suivants entrent 11 à 13 % plus profond ; la cause n’est pas établie, le contact manquant entre éclats et bois est le premier suspect. C’est l’ordre de grandeur de l’effet du maillage (9 % entre Rapide et Fin à 14 m/s). Diviser le pas de temps par deux ne change pas les profondeurs de plus de 1 %. Le bilan d’énergie est resté sous 0,6 J dans ces essais, et sous 1,6 J dans la page. La hache reste parfois plantée, par exemple dans une seconde entaille 3 cm plus haut. L’issue, plantée ou rejetée, est sensible aux détails numériques : avec un plafond de frottement plus bas entre lèvres, le premier coup à 8 m/s restait planté.

La page utilise un pas de temps de 0,8 fois la limite de stabilité estimée, contre 0,6 pour le tableau. Sur un tronc de 18 cm, les profondeurs sont les mêmes : 9,0 mm à 8 m/s, puis 20,5 et 30,4 mm à 11 m/s (30,2 à 0,6), avec un bilan sous 0,5 J.

Une étape prend environ 0,55 ms pour 7 488 cellules, et un coup en demande 2 300 à 3 700 : il faut 2 à 6 s de calcul pour 4 à 10 ms simulées. Le coup est donc préparé dès la visée, sur une copie du tronc, et montré à vitesse réelle au clic. Un coup préparé après trois préparations annulées donne les mêmes entaille, masse perdue et nombre de nœuds qu’un coup direct ; les positions ne diffèrent pas plus qu’entre deux coups directs (quelques millionièmes). Le geste de la hache avant l’impact et son recul après sont des animations, à la vitesse d’impact réglée et à la vitesse de sortie calculée. Les éclats partent à leur vitesse calculée, freinés par l’air (coefficient de traînée 1).

### Niveau Temps réel

Les profondeurs dépendent du maillage plus que ne le laissait penser le seul essai à 14 m/s cité plus haut : sur un tronc de 18 cm, le niveau Rapide coupe 20 à 27 % moins profond que le niveau Fin. La cause est identifiée. Les joues poussent devant elles une bande de bois écrasée en travers du fil, à environ 49 % de déformation plastique, et cette bande fait toujours **une cellule** d’épaisseur le long du fil. Son travail, environ 60 % de l’énergie du coup, croît donc avec la taille de la cellule.

Le niveau Temps réel (13 × 17,5 × 22,5 mm) corrige cet effet par la méthode de la bande de fissuration (Bažant et Oh, 1983) : les résistances à l’écrasement transverse sont multipliées par 7 / 17,5 = 0,40, rapport de la cellule du niveau Fin à la sienne. Ce facteur n’est pas ajusté. Les cellules coupées par l’écorce sont pondérées par la part de bois qu’elles contiennent, sinon la largeur de lame engagée au début du coup dépend du diamètre. Les niveaux Rapide et Fin ne sont pas corrigés.

Profondeurs en mm, carte graphique, hache par défaut, lame au milieu du tronc :

| Tronc, coup | Fin | Rapide | Temps réel |
| --- | ---: | ---: | ---: |
| 18 cm, 8 m/s | 12,3 | 9,0 (−27 %) | 9,2 (−25 %) |
| 18 cm, 14 m/s | 27,9 | 21,0 (−25 %) | 21,3 (−24 %) |
| 18 cm, 11 m/s, coup 1 à 25 cm | 18,9 | 14,4 (−24 %) | 15,3 (−19 %) |
| coup 2, même entaille | 32,6 | 24,1 (−26 %) | 32,8 (+1 %) |
| coup 3, à 28,5 cm | 19,4 | 14,9 (−23 %) | 18,4 (−5 %) |
| coup 4, à 25 cm | 45,5 | 36,5 (−20 %) | 46,7 (+3 %) |
| 24 cm, 11 m/s | 19,0 | 14,1 (−26 %) | 14,9 (−22 %) |

Le niveau Fin sert de référence faute de mieux : il n’est pas convergé non plus, et l’épaisseur réelle de la bande écrasée n’est pas mesurée. Après ces quatre coups, le bois perdu est de 73 g au niveau Fin, 45 g au niveau Rapide et 152 g en temps réel, où les éclats font la taille d’une cellule.

Sur processeur, en double précision, la même série donne 15,0 ; 27,7 ; 18,6 ; 39,3 mm. Les coups répétés dans la même entaille entrent 18 à 19 % plus profond sur la carte, écart déjà noté ci-dessus et toujours inexpliqué.

Temps de calcul sur GTX 1060 : 0,4 à 0,9 s par coup pour un tronc de 18 cm, jusqu’à 1,6 s dans la page pendant l’affichage. Entre le clic et le contact : 0,57 à 0,70 s sur plus de 80 coups joués dans la page, y compris en cliquant 60 ms après avoir déplacé la visée. Abattage complet, coups répartis sur trois largeurs et deux hauteurs : 11 coups pour 14 cm et 22 pour 18 cm dans un essai, 24 coups pour 14 cm dans la page avec d’autres visées. Ce compte n’a été comparé ni à une mesure, ni au niveau Fin, ni à la loi réduite ci-dessous, qui donne des centaines de coups pour des troncs de 24 à 32 cm.

Section restante à la chute, calculée en Node sur le processeur (18 cm, 14 m, incliné de 3°, soit un moment de 302 N·m) : dans cinq séquences de coups qui entament toute la largeur, sur un à trois plans et d’un côté ou des deux, l’arbre tombe en 17 à 29 coups, quand le plan le plus faible garde 4 à 7 % de la section. Au coup précédent il en garde 6 à 10 %, pour une charge de la charnière de 44 à 97 % : la charge reste faible longtemps, puis monte en quelques coups. Avec des coups portés au seul milieu de la largeur, les deux flancs restent (17 % de la section, charge de 10 %), la lame passe ensuite sans toucher le bois et l’arbre ne tombe pas.

### Corrections du contact (tous les niveaux)

En variant hauteurs et largeurs, 5 à 7 coups sur 50 créaient de l’énergie, jusqu’à 310 J pour un coup de 97 J. Les causes trouvées :

- les lèvres d’une entaille gardaient leur côté quand le coup suivant visait une autre hauteur : du bois situé à côté de la lame était poussé à travers la tête. Le côté est maintenant recalculé pour le plan frappé ;
- un éclat passé de l’autre côté entrait par le flanc de la tête avec une profondeur non nulle ;
- l’énergie de contact d’une cellule broyée n’était pas comptée (perte de 2 à 4 J) ;
- une face touchée par le seul coin du tranchant était comptée comme coupée, ce qui élargissait la lame.

Après correction, 270 coups variés restent sous 4 J d’écart, dont 264 sous 1,5 J. Un saut de 125 J, vu une fois avant la dernière correction, ne s’est pas reproduit ; sa cause n’est pas établie. Un coup préparé dont l’écart dépasse 8 J est recalculé avant d’être montré. `split-check.mjs` vérifie les deux premiers points et le bilan.

Le trajet à vide de la hache dans une entaille ouverte est sauté : le calcul commence au premier contact.

### Loi réduite de la démo Arbres

Un coup complet coûte trop cher pour un jeu. `demos/arbres/chop.js` reprend donc les calculs complets à 8 et 11 m/s sous forme d’une loi d’énergie. Le travail pour passer de la profondeur D₀ à D₁ vaut A (D₁ − D₀) + B (D₁² − D₀²) / 2, avec A = 3,77 kN (arête et coupe) et B = 173 kN/m (joues). La part restituée vaut 0,25. La loi reproduit les cinq coups de calibration à 12 % près au plus (ajustement fait avant la dernière correction du contact, qui a changé les profondeurs de moins de 3 %). Elle reproduit aussi à 6 % près les trois coups à 14 m/s, qui n’ont pas servi à l’ajustement. `node demos/arbres/check.mjs` le vérifie. Le terme de joue est réparti entre les deux lèvres. Une lèvre dont le bois a sauté ne compte plus que sous le fond de l’éclat : une entaille ouverte avance plus vite. Le bois compris entre deux entailles distantes de moins de 7 cm saute en éclat. La chute utilise la même charnière plastique, sur une grille de 4 mm. Les autres essences sont extrapolées par leur masse volumique, sans calcul complet.

Avec cette loi, à 11 m/s, il faut environ 300 coups pour un bouleau de 24 cm, 360 pour un épicéa ou un pin de 30 à 32 cm, et 1 460 pour un chêne de 40 cm. Aucune mesure publiée du nombre de coups n’a été trouvée pour comparer. La hache rejetée et les copeaux de la taille d’une cellule rendent probablement le modèle plus lent qu’un bûcheron.

### Limites

- Un coup coûte 2 à 6 s de calcul sur une GTX 1060, et 1 à 3 min sur un processeur. Un abattage complet, de plusieurs centaines de coups, reste long.
- La coupe suit des plans de faces horizontaux, et la tête ne tourne pas.
- Le tronc est homogène, sans nœuds, aubier, écorce mécanique ni contreforts racinaires.
- La charnière est un critère de section plastique, pas un calcul de la chute : pas de rupture progressive de la charnière, de glissement sur la souche ou de fente du tronc (« chaise de barbier »).
