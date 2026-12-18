# Sylva 0.4.0 · Bac à sable et dynamique du bois

**[Ouvrir Sylva](runs/sylva.html)** dans un navigateur récent avec WebGL 2 et `DecompressionStream`. Le HTML autonome contient le bac à sable, le fendage à la hache, l’abattage et les six essais. Le fendage demande aussi les Web Workers. Il fonctionne hors ligne sans serveur. Pour le déplacer sur un autre ordinateur, seul ce fichier est nécessaire.

## Bac à sable

Dans **Bac à sable → Panneau → Épaisseur**, choisir entre 5 et 100 mm par pas de 1 mm (18 mm par défaut). Le curseur affiche aussi la masse du panneau. Changer l’épaisseur crée un panneau neuf et efface le relevé. Les autres réglages sont conservés. Le CSV indique l’épaisseur en mètres dans `thickness_m`.

Le panneau est fixé sur ses deux côtés. Les interactions s’accumulent jusqu’à **Panneau neuf**, qui conserve les réglages et efface les dégâts et le relevé.

| Outil | Geste |
| --- | --- |
| **Lancer** | Viser le panneau avec la souris et cliquer, ou toucher le point voulu. Pour orienter le lancer, maintenir Ctrl : le point visé se fige et une flèche apparaît. Déplacer la souris l’incline comme une fronde, la bille partant à l’opposé du pointeur, jusqu’à 60° de la normale. Cliquer pour lancer. La direction est conservée après le relâchement de Ctrl. **Redresser** revient au lancer perpendiculaire. **Distance de lancer** règle l’écart entre la bille et le bois au départ, de 5 à 400 mm (42 mm par défaut), mesuré perpendiculairement au panneau. La bille vole sans gravité à vitesse constante : la distance change le point de départ et la durée du vol, pas la vitesse à l’impact. Attendre le retour de la bille avant le lancer suivant. |
| **Presser** | Maintenir et glisser sur le bois. Un clic court effectue une pression jusqu’à la profondeur choisie. |
| **Saisir** | Attraper une zone du panneau ou un morceau tombé dans le plateau, déplacer et relâcher. |
| **Marteau** | Cliquer à gauche pour frapper ou relancer une frappe à tout moment. Cliquer à droite pour rappeler le marteau à tout moment. La tête suit la souris en permanence, sur la planche ou à côté, jusqu’aux bords du bac (± 0,40 m en largeur, de −0,28 à 0,30 m en hauteur), y compris pendant la frappe, l’appui et le retour, à 1,2 m/s au plus latéralement. Déplacée dans le bois, elle pousse et peut déchirer les bords. **Verrouiller la cible** la fixe sur le dernier point frappé. **Vitesse de base** règle la vitesse d’un clic court (0,5 m/s par défaut). Maintenir le clic ajoute jusqu’à 2,5 m/s. **Masse de la tête** va de 0,2 à 3 kg (0,99 kg par défaut) sans changer sa forme. Sans commande, sa tête reste en appui ou coincée jusqu’au prochain clic. |
| **Caméra** | Glisser pour tourner. Avec les autres outils, glisser avec le clic molette. La molette zoome. En mode caméra, deux doigts permettent de zoomer sur écran tactile. **↺ Vue** recentre le panneau. |

Pour un premier essai, cliquer au centre avec les valeurs initiales. Activer **Dommages** pour colorer les zones qui ont subi une rupture, puis passer en **Caméra** pour dégager la vue. Choisir **Panneau neuf**, désactiver **Rupture** et répéter au même endroit pour observer le rebond. Décocher **Rupture** en cours de calcul bloque les nouvelles ruptures sans réparer les précédentes.

La vitesse d’affichage initiale est × 0,35. **Pause** suspend la simulation et **▸|** avance de 4 pas, soit 16,7 ms. Les raccourcis sont Espace et Flèche droite quand aucun contrôle n’a le focus. Le calcul se met au repos après stabilisation et reprend à la prochaine action. **Données CSV** exporte les deux dernières minutes de temps simulé, à 60 relevés par seconde, en unités SI.

### Frappes répétées au marteau

1. Sur un **Panneau neuf** de 18 mm, conserver les réglages initiaux, avec **Rupture** cochée. Choisir **Marteau**, puis **Verrouiller la cible** pour viser le centre. Pour choisir un autre point, le frapper une fois avant de le verrouiller.
2. À **0,87 m/s**, cliquer à gauche pour frapper, puis à droite pour rappeler le marteau. On peut commander à nouveau sans attendre que le marteau soit revenu. Activer **Dommages** pour suivre les premières fissures. Dans le test automatisé, la tête passe au quatrième coup après stabilisation entre les frappes. La vitesse, le temps passé en appui et l’état du bois changent ce résultat.
3. Tourner la vue en glissant avec le clic molette pour inspecter les deux faces. Un passage assez large laisse le marteau ressortir librement. Si les bords accrochent la tête, ils peuvent freiner le retour ou la coincer. **Dégager** augmente la traction et conserve le panneau en l’état, avec le risque de nouvelles ruptures pendant le retrait.

Pour comparer avec un passage libre, utiliser **Lancer** sur un panneau neuf avec une bille de 160 mm, de 1,55 kg et de vitesse initiale 5 m/s. Viser le centre, attendre la chute des débris puis tester le marteau au milieu de l’ouverture.

Les colonnes `hammer_*` du CSV donnent la position, la vitesse axiale, le nombre de coups et l’état de l’outil. `hammer_depth_m` est l’avance par rapport à la face avant initiale, positive vers le fond. Une grande avance peut correspondre à une simple flexion. `hammer_passed` signale le passage du rebord de la tête, `hammer_caught` un blocage et `hammer_assist` le recours au dégagement. `hammer_drag_impulse_Ns` cumule l’impulsion opposée au retrait pour le coup en cours. `hammer_mass_kg` donne la masse réglée et `ball_dir_*` la direction unitaire du lancer, et `launch_gap_m` la distance de lancer.

### Interpréter le direct

Le navigateur calcule un réseau de 30 × 18 volumes sur deux couches, soit 1 080 points matériels. Le pas est fixe à 1/240 s. Les liaisons élastiques longitudinales, transversales et diagonales sont résolues par XPBD sur le processeur. En mode lancer, la bille vole librement dans la direction choisie et échange de la quantité de mouvement avec le panneau dans les trois directions. En mode pression, sa position est imposée. Le GPU assure l’affichage Three.js.

La tête en acier de 50 mm de diamètre pèse par défaut environ 0,99 kg dans le modèle. Le réglage de masse modifie son inertie et la traction de retour, de force fixe, la ramène plus lentement si elle est lourde. Son profil de révolution sert au rendu et aux contacts avec le bois, y compris au niveau du col et du rebord. Le guide limite l’avance à 76 mm et applique une traction plus douce lorsque du bois se trouve sur le trajet du retour. Le blocage exige une réaction du bois et un ralentissement persistant. Le calcul suit l’axe de frappe, sans simuler les collisions du manche ni le mouvement du poignet. La maille de 22 mm limite la précision de la forme du trou et du frottement.

Les pourcentages de rigidité et de résistance multiplient les paramètres du modèle réduit. Le réglage des fibres modifie à la fois le veinage et les propriétés des liaisons. Une compression peut raccourcir les fibres de façon permanente. L’endommagement croît jusqu’à la suppression de la liaison. La flèche est le déplacement transversal maximal en valeur absolue de la face avant encore reliée aux fixations. La masse détachée compte les points déconnectés des deux supports.

Les valeurs du direct sont **qualitatives**. Le modèle privilégie le temps de réponse, avec une rigidité réduite, un amortissement numérique et une vitesse bornée. La gravité ne s’applique qu’aux fragments libres. Le plateau limite leur déplacement et les collisions entre fragments ne sont pas résolues. Les comparaisons expérimentales du moteur C++ concernent les calculs hors ligne.

## Hache : fendre une bûche

Le bouton **Hache** ouvre une bûche d’épicéa posée debout sur un billot. Survoler le dessus de la bûche place le plan de la lame, en vert. Cliquer frappe à cet endroit, comme **Frapper**. Le coup est calculé en arrière-plan et s’affiche au ralenti à mesure. L’horloge indique le temps simulé.

| Réglage | Plage | Défaut |
| --- | --- | --- |
| **Masse de la tête** | 1 à 3,5 kg | 2 kg |
| **Vitesse à l’impact** | 3 à 14 m/s | 9,6 m/s, moyenne mesurée par Päivinen et Heinimaa (2009) |
| **Angle du tranchant** | 20 à 60° | 30° |
| **Frottement acier-bois** | 0,10 à 0,50 | 0,25 |
| **Diamètre**, **Longueur** | 10 à 30 cm, 15 à 40 cm | 18 cm, 25 cm |
| **Écart au cœur** | 0 à 80 % du rayon | 0 |
| **Précision du maillage** | Rapide, Fine, Très fine | Rapide |

Avec les valeurs initiales, le coup apporte 92 J et fend la bûche en 2 ms environ. Un coup trop faible laisse la hache **coincée**. Frapper de nouveau reprend la bûche dans son état, fissures comprises. Un tranchant de 30° avec un frottement de 0,25 n’est pas autobloquant : les lèvres comprimées peuvent repousser la hache, qui **rebondit**. Après la rupture, les morceaux tombent en corps rigides sur le billot ou au sol. **Revoir** rejoue le coup puis la chute. **Bûche neuve** recommence avec les réglages en cours. Changer le diamètre, la longueur ou la précision crée une bûche neuve.

Le panneau de droite répartit l’énergie du coup entre fissuration, écrasement du bois (sous le tranchant et sur les joues), frottement, mouvement du bois, énergie élastique, énergie restant dans la hache, viscosité et billot. **Écart du bilan** est l’erreur numérique de conservation. **Données CSV** exporte le relevé du coup : temps, pénétration, efforts vertical et latéral sur la tête, vitesse, surface fissurée, nombre de morceaux et énergies.

Un coup prend de 10 à 30 s en précision **Rapide** selon l’ordinateur, quelques minutes en **Fine** et davantage en **Très fine**.

Le calcul reprend la loi orthotrope du moteur C++ : écrouissage en écrasement, trois branches de relaxation et effet de vitesse. L’orthotropie est cylindrique autour du cœur. Les fissures sont cohésives et insérées par dédoublement des nœuds. Leur front avance selon le taux de restitution d’énergie, mesuré par fermeture virtuelle de fissure (VCCT) avec le critère mixte de Wu. La hache est un coin rigide à deux translations, avec frottement de Coulomb et résistance du tranchant. Voir [la validation du fendage](docs/validation.md#fendage-à-la-hache) pour les vérifications, la comparaison expérimentale et les limites.

## Abattage : couper un tronc

Le bouton **Abattage** ouvre le pied d’un épicéa vert. Le calcul du coup porte sur 50 cm de tronc encastré en haut et en bas ; le reste de l’arbre est une poutre dont l’équilibre est calculé en continu (voir plus bas). Le curseur devient une hache là où un clic frappe ; ailleurs, une main indique que glisser tourne la vue. Survoler le tronc entre 18 et 32 cm de haut place la lame, marquée d’un trait sur l’écorce, sur un plan horizontal, par pas de 10 mm (17,5 mm en temps réel). La lame suit aussi le pointeur en largeur : il faut entamer les flancs du tronc pour l’abattre. **Frapper** lance le coup à cet endroit, du côté visé. Le coup est calculé en arrière-plan et s’affiche au ralenti.

| Réglage | Plage | Défaut |
| --- | --- | --- |
| **Masse de la tête** | 1 à 2,5 kg | 1,6 kg, hache d’abattage |
| **Vitesse à l’impact** | 5 à 16 m/s | 11 m/s |
| **Angle du tranchant** | 18 à 45° | 25° |
| **Frottement acier-bois** | 0,10 à 0,70 | 0,40 |
| **Traction maximale du bûcheron** | 200 à 6 000 N | 3 500 N |
| **Diamètre**, **Hauteur de l’arbre**, **Inclinaison** | 12 à 26 cm, 1 à 30 m, 0 à 10° | 18 cm, 14 m, 3° |
| **Précision du maillage** | Temps réel, Rapide, Fine | Temps réel |

Aucune mesure publiée ne donne la vitesse d’une hache d’abattage. 9,6 m/s est la moyenne mesurée au fendage (Päivinen et Heinimaa, 2009). Le frottement acier-bois augmente avec l’humidité (McKenzie et Karpovich, 1968) : 0,4 est un ordre de grandeur pour du bois vert.

Après chaque coup, si la hache reste **plantée**, maintenir **Retirer la hache** applique une force croissante jusqu’à la traction maximale. Le bois détaché de la souche et du tronc tombe en copeaux, retirés du calcul ; leur énergie est comptée dans « matière enlevée ». Le bois revient ensuite au repos. Le bandeau indique la profondeur de la dernière coupe, celle de l’entaille, la masse enlevée, le déplacement du sommet de l’arbre et la part de la charnière sollicitée.

L’arbre penche vers la gauche de la vue de départ, de l’angle réglé, et cette inclinaison se voit. Au-dessus de l’entaille, c’est une poutre avec son poids, posée sur la charnière que laissent les coups : le bois restant, élastique puis plastique. Son mouvement est calculé à chaque image, entre les coups comme pendant. Chaque coup lui transmet la quantité de mouvement que perd la hache, et change la charnière. Pour un arbre de 18 cm et 14 m, le sommet bouge de 1 à 5 mm aux premiers coups : cela ne se voit pas, d’où la mesure affichée. Quand il reste moins d’un tiers de la section, l’arbre penche de plusieurs centimètres de plus à chaque coup et se balance lentement. Il part de lui-même, sous son seul poids, quand la charnière cède ; il pivote ensuite sur le bord de la souche.

Avec WebGPU (Chrome ou Edge à jour), l’impact se joue à sa vitesse réelle. Un coup demande 2 à 6 s de calcul sur une GTX 1060, pour 4 à 10 ms de choc : il est donc calculé d’avance, dès que la lame est placée, sur une copie du tronc. Au clic, la hache s’arme, frappe une fois et revient en garde, en 0,6 s jusqu’à l’impact. Si le calcul n’est pas fini, elle s’arme à mesure qu’il avance. Une barre en bas de la fenêtre indique la part calculée, estimée d’après le ralentissement de la tête puis le relâchement du bois. Changer de visée ou de réglage relance la préparation. « Revoir au ralenti » rejoue le dernier coup en quatre secondes.

Le niveau **Temps réel**, sélectionné par défaut, utilise environ 1 500 cellules au lieu de 7 500. Rien du calcul ne se voit : ni barre, ni ralenti. Au clic la hache s’arme, et s’abat dès que sa pénétration est calculée, 0,6 s après le clic si le calcul suit. La tête apparaît d’un coup au plus profond, comme dans un vrai coup qui dure 5 à 12 ms, et y reste le temps que la suite soit calculée : repoussée par le bois, elle ressort ; tenue, elle recule de quelques millimètres et reste plantée. La ligne « Calcul du coup » donne les deux durées de calcul du dernier coup, jusqu’au fond puis jusqu’à la fin, avec son nombre de pas de temps, et la ligne sous la vue nomme la carte graphique utilisée. La carte calcule tout le coup sans s’arrêter, fissures comprises. Sur une carte Intel UHD intégrée, ces durées sont le plus souvent de 0,5 à 1,1 s et de 0,8 à 1,7 s, pour 1 800 à 4 100 pas : l’impact suit le clic de 0,6 s quand la visée est restée en place une seconde, sinon de 0,6 à 1,0 s le plus souvent, puis la tête reste jusqu’à 0,7 s dans le bois. Les profondeurs restent proches du niveau Fine, mais les éclats sont plus gros et l’entaille perd environ deux fois trop de bois.

Quand la hache reste plantée, maintenir le clic droit n’importe où dans la vue : la traction croît avec la durée de l’appui, de zéro à la traction maximale en 1,2 s, comme la charge du marteau dans le bac à sable. La hache sort dès que la traction atteint l’effort nécessaire ; relâcher plus tôt la laisse plantée. Maintenir le clic gauche sur la hache ou le bouton « Retirer la hache » fait de même. Pendant la traction, le manche est travaillé d’avant en arrière dans le plan de la lame, de plus en plus fort : c’est une animation, l’effort nécessaire reste celui d’une traction droite. On peut ensuite frapper de nouveau.

Sans WebGPU, le calcul se fait sur le processeur, en 1 à 3 min par coup, ou 7 à 15 s au niveau Temps réel, et la barre reste affichée. La ligne sous la vue indique lequel des deux est utilisé. Au niveau Temps réel, un tronc de 14 à 18 cm tombe en une vingtaine de coups répartis sur sa largeur. Voir [la validation de l’abattage](docs/validation.md#abattage) pour le modèle, les résultats et les limites.

La démo [Arbres](demos/arbres/index.html) propose le marteau et la hache. Sa hache utilise une loi d’énergie ajustée sur ces calculs, en temps réel.

## Essais enregistrés

Le bouton **Essais** ouvre les six simulations par éléments finis du moteur C++17. Revenir au bac à sable conserve le panneau en cours.

- **↶** relance la scène depuis le début. **‹** et **›** suivent les instants réellement enregistrés.
- Glissez sur le panneau pour tourner, utilisez la molette pour zoomer. En pause, survolez un élément pour lire ses valeurs.
- Sélectionnez **Coupe**, **Maillage** et **Rupture** pour explorer les interfaces. **Contact** masque ou réaffiche le corps d’essai.
- Cliquez sur une courbe ou sur **Voir le pic** pour atteindre son maximum en valeur absolue. **Données CSV** exporte l’historique de la scène.
- Pour modifier les paramètres d’un essai par éléments finis, relancez le calcul C++ correspondant.

> Le modèle est expérimental. Les fragments et la trajectoire des fissures dépendent de la discrétisation. Voir [résultats, hypothèses et limites](docs/validation.md) avant d’interpréter les mesures.

## Recréer la démo

Depuis la racine du projet, sous Linux ou WSL, prévoir CMake ≥ 3.16, un compilateur C++17, Python ≥ 3.8, NumPy et Node.js 20 avec npm. SciPy sert aux analyses. La première installation des dépendances peut nécessiter un accès réseau.

```bash
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r requirements.txt
python3 tools/demo.py --threads 2
```

Le script installe les dépendances de la visionneuse si elles manquent, compile, lance CTest, calcule les six essais dans `runs/demo/` et vérifie le HTML avant de remplacer `runs/sylva.html`. Compter plusieurs minutes selon la machine. Pour une première exécution courte ou pour réutiliser les trajectoires existantes, choisir l’une de ces commandes.

```bash
python3 tools/demo.py --level 0 --frames 15 --runs runs/rapide --out runs/rapide.html
python3 tools/demo.py --repack
```

## Utiliser le moteur seul

Le calcul C++ fonctionne sans Node.js et sans bibliothèques Python. CTest ajoute les tests de la ligne de commande si Python est disponible.

```bash
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DSYLVA_BUILD_EXAMPLES=ON
cmake --build build --parallel 4
(cd build && ctest --output-on-failure)
./build/wood --help
./build/wood panel --level 1 --threads 2 --out runs/mon-panneau
./build/cantilever > runs/vibration.csv
```

Pour intégrer le moteur, l’exemple [cantilever.cpp](examples/cantilever.cpp) construit une grille, impose une vitesse initiale et suit le déplacement du bord libre. Dans un projet CMake parent, utiliser `add_subdirectory` puis lier la cible `sylva`. OpenMP est facultatif. Pour le désactiver, configurer avec `-DSYLVA_OPENMP=OFF`. L’option `-DSYLVA_NATIVE=ON` active les optimisations du processeur local avec GCC ou Clang.

| Scène | Essai | Épaisseur par défaut | Durée par défaut |
| --- | --- | ---: | ---: |
| `panel` | Remplissage encastré sur ses quatre bords | 12 mm | 6 ms |
| `slam` | Porte arrêtée par son dormant | 36 mm | 38 ms |
| `pad` | Flexion sous tampon souple | 36 mm | 9 ms |
| `dent` | Indentation par une bille | 36 mm | 9 ms |
| `punch` | Choc d’un poinçon plat | 36 mm | 12 ms |
| `wedge` | Indentation par un coin arrondi | 36 mm | 9 ms |

La démo limite `dent` à 3 ms pour suivre l’empreinte au voisinage du premier contact. Le niveau 0 sert au débogage. Les niveaux 1 à 3 augmentent le nombre d’éléments et réduisent le pas de temps. Comparer plusieurs résolutions avant de retenir un résultat local. Les options `--slope` et `--rings` sont en degrés. Le séparateur décimal de la ligne de commande est le point.

## Analyser un calcul

```bash
python3 tools/inspect_run.py runs/mon-panneau
(cd viewer && npm ci && npm run build)
python3 tools/pack.py runs/mon-panneau -o runs/mon-panneau.html
node viewer/check.mjs runs/mon-panneau.html
```

On peut passer plusieurs dossiers à `pack.py`. Si la démo a déjà été générée et que les sources JS sont inchangées, sauter la commande npm. Pour tester dans un vrai navigateur, lancer `(cd viewer && CHROMIUM=/chemin/vers/chromium npm test)` après avoir créé la démo. Le test Playwright vérifie les interactions du bac à sable et des essais, le format mobile et le téléchargement CSV. La commande `(cd viewer && npm run check)` teste la dynamique et la géométrie des deux modes dans Node.js sans navigateur, puis le modèle de fendage (environ 40 s). `(cd viewer && node split-check.mjs --full)` ajoute la convergence en maillage et les essais de Warguła et al. (compter une heure).

Chaque répertoire de résultats correspond à un seul calcul. Utiliser des dossiers différents pour deux simulations concurrentes. Un nouveau calcul réussi dans le même dossier remplace les sorties précédentes. Les fichiers `.part` sont des écritures inachevées.

| Fichier | Contenu |
| --- | --- |
| `run.json` | Paramètres, taille du maillage, pas de temps, masse détachée et extrêmes relevés à chaque pas |
| `history.csv` | Historique échantillonné en unités SI, y compris les instants des images |
| `frames.syl` | États binaires pour la relecture, désactivés avec `--frames 0` |
| `final.vtu` | État final ouvrable dans ParaView, désactivé avec `--no-vtk` |

Le fichier CSV suit le nœud initial le plus proche du centre de la face avant. S’il se dédouble, la sonde suit son identifiant d’origine. Un fragment peut l’emporter. Le résumé du calcul utilise tous les pas de temps et son pic peut donc dépasser le maximum du CSV. Les couleurs et les positions dans le HTML sont quantifiées et interpolées. Pour les mesures, utiliser les sorties du moteur.
