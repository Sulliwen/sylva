# Données

## `aalto.csv`

Courbes force-déplacement issues de :

> Tito Adibaskoro, Wojciech Sołowski, Simo Hostikka (2021). *Load-Displacement History Data and Video Recording of Norway Spruce Compression Experiment Perpendicular to Grain Direction*. Aalto University. Zenodo. https://doi.org/10.5281/zenodo.5721130

Licence : [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).

Modifications : trois courbes extraites du classeur original `Load-Disp History.xlsx`, puis rééchantillonnées par interpolation linéaire tous les 0,05 mm (de 0 à 19,95 mm) avec `tools/fit.py`. Les colonnes ont été renommées (`displacement_mm`, `force_1_kN`, `force_2_kN`, `force_3_kN`). Les données d'origine n'ont pas été modifiées autrement.
