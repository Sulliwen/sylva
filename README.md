# Sylva 0.4.0 · Bac à sable et dynamique du bois

**[Ouvrir Sylva](runs/sylva.html)** dans un navigateur récent avec WebGL 2 et `DecompressionStream`. Le HTML autonome contient le bac à sable et les six essais. Il fonctionne hors ligne sans serveur. Pour le déplacer sur un autre ordinateur, seul ce fichier est nécessaire.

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

On peut passer plusieurs dossiers à `pack.py`. Si la démo a déjà été générée et que les sources JS sont inchangées, sauter la commande npm. Pour tester dans un vrai navigateur, lancer `(cd viewer && CHROMIUM=/chemin/vers/chromium npm test)` après avoir créé la démo. Le test Playwright vérifie les interactions du bac à sable et des essais, le format mobile et le téléchargement CSV. La commande `(cd viewer && npm run check)` teste la dynamique et la géométrie des deux modes dans Node.js sans navigateur.

Chaque répertoire de résultats correspond à un seul calcul. Utiliser des dossiers différents pour deux simulations concurrentes. Un nouveau calcul réussi dans le même dossier remplace les sorties précédentes. Les fichiers `.part` sont des écritures inachevées.

| Fichier | Contenu |
| --- | --- |
| `run.json` | Paramètres, taille du maillage, pas de temps, masse détachée et extrêmes relevés à chaque pas |
| `history.csv` | Historique échantillonné en unités SI, y compris les instants des images |
| `frames.syl` | États binaires pour la relecture, désactivés avec `--frames 0` |
| `final.vtu` | État final ouvrable dans ParaView, désactivé avec `--no-vtk` |

Le fichier CSV suit le nœud initial le plus proche du centre de la face avant. S’il se dédouble, la sonde suit son identifiant d’origine. Un fragment peut l’emporter. Le résumé du calcul utilise tous les pas de temps et son pic peut donc dépasser le maximum du CSV. Les couleurs et les positions dans le HTML sont quantifiées et interpolées. Pour les mesures, utiliser les sorties du moteur.
