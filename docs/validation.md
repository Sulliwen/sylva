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
