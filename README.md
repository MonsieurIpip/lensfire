<p align="center">
  <img src="assets/icon.svg" width="96" alt="">
</p>
<h1 align="center">LENSFIRE</h1>
<p align="center"><b>Le FPS dans la vraie vie : battle royale, capture du drapeau, roi de la colline.</b><br>Ton téléphone est ton arme, la caméra reconnaît les corps de tes amis.</p>

<p align="center">
  <img src="docs/hud.png" width="820" alt="Vue de jeu : la caméra détecte les joueurs, l'arme est visible à l'écran">
</p>

Lensfire est un jeu de tir en réalité augmentée qui se joue **dans le navigateur du téléphone**, tenu à l'horizontale. Pas d'application à installer, pas de compte, pas de serveur : tu partages un lien, tes amis l'ouvrent, et la partie commence.

## ▶ [Jouer maintenant : monsieuripip.github.io/lensfire](https://monsieuripip.github.io/lensfire/)

À ouvrir sur téléphone, dans Chrome (Android) ou Safari (iPhone).

## Sommaire

- [Comment on joue](#comment-on-joue)
- [Modes de jeu](#modes-de-jeu)
- [Fonctionnalités](#fonctionnalités)
- [Captures d'écran](#captures-décran)
- [Armes et règles](#armes-et-règles)
- [Héberger le jeu sur GitHub Pages](#héberger-le-jeu-sur-github-pages)
- [Comment ça marche techniquement](#comment-ça-marche-techniquement)
- [Lancer le projet en local](#lancer-le-projet-en-local)
- [Personnaliser le jeu](#personnaliser-le-jeu)
- [Limites connues et dépannage](#limites-connues-et-dépannage)
- [Sécurité et bon sens](#sécurité-et-bon-sens)
- [Licence](#licence)

## Comment on joue

1. **Chacun vient avec une tenue reconnaissable.** Le jeu identifie chaque joueur à sa tenue scannée (haut et bas), aidé par le GPS et la boussole. Des hauts de couleurs bien différentes donnent le meilleur résultat.
2. Un joueur ouvre le jeu, entre son pseudo et touche **Créer une partie**. Il obtient un code à 5 caractères et un bouton **Partager le lien**.
3. Les autres ouvrent le lien (ou tapent le code) et arrivent dans le salon.
4. Dans le salon, touche **Scanner une tenue**, cadre un joueur de la tête aux genoux, choisis son nom et valide. Faites-le pour chaque joueur : chaque ligne du salon indique si la tenue est scannée et si le GPS du joueur répond.
5. L'hôte choisit le **mode de jeu**, règle la partie (durée, zone, points de vie, temps pour se cacher) et la lance.
6. Tout le monde se disperse pendant le compte à rebours, puis c'est parti : **vise un corps, touche l'écran pour tirer**. En battle royale, le dernier en vie gagne.

Pour essayer seul, le **mode entraînement** compte n'importe quel corps visible comme une cible.

## Modes de jeu

L'hôte choisit le mode dans les réglages du salon.

| Mode | Équipes | But |
| --- | --- | --- |
| **Battle royale** | chacun pour soi | Être le dernier en vie. Zone GPS qui rétrécit, puis tempête finale. |
| **Capture du drapeau** | Rouge contre Bleue | Aller toucher le drapeau adverse et le ramener à sa base. 3 captures pour gagner. |
| **Roi de la colline** | Rouge contre Bleue | Tenir la colline sans adversaire dessus : 1 point par seconde, 120 points pour gagner. |

| Capture du drapeau | Roi de la colline |
| --- | --- |
| <img src="docs/ctf.png" alt="Capture du drapeau : score, direction du drapeau ennemi, porteur signalé par un fanion"> | <img src="docs/koth.png" alt="Roi de la colline : score, direction et état de la colline"> |

**Les équipes.** Dans les deux modes à objectif, les joueurs sont répartis automatiquement entre l'équipe Rouge et l'équipe Bleue à leur arrivée, et chacun peut changer avec **Changer d'équipe**. En jeu, les cadres et les noms prennent la couleur de l'équipe, les coéquipiers sont marqués « Allié » et on ne peut pas les blesser. Un joueur éliminé **réapparaît après 10 secondes**, chargeurs pleins. Il n'y a ni zone ni tempête : la partie s'arrête à la fin du chrono, et l'équipe qui a le plus de points gagne (égalité possible).

**Les points GPS.** Les drapeaux et la colline n'existent pas physiquement : ce sont des positions GPS, posées dans le salon avant de lancer.

- *Capture du drapeau.* Un joueur de chaque équipe va à l'endroit choisi pour sa base et touche **Poser le drapeau ici**. Si un drapeau n'est pas posé, les bases sont placées à 60 m au nord et au sud de l'hôte au lancement.
- *Roi de la colline.* N'importe quel joueur va à l'endroit voulu et touche **Poser la colline ici**. Sinon, la colline est la position de l'hôte au lancement.

**Capture du drapeau, en détail.** On ramasse le drapeau adverse en s'en approchant à moins de 12 m. On marque en revenant à moins de 12 m de sa propre base, à condition que son propre drapeau y soit. Si le porteur est éliminé, le drapeau tombe sur place : un adversaire peut le reprendre, un coéquipier du drapeau le renvoie à sa base en le touchant, et il y retourne seul au bout de 30 secondes. Le porteur est signalé par un fanion au-dessus de son cadre et son écran est bordé d'or.

**Roi de la colline, en détail.** La colline est un cercle de 15 m de rayon. Chaque seconde où une seule équipe a des joueurs en vie dessus, elle gagne 1 point. Si les deux équipes y sont, elle est contestée et personne ne marque.

**Trouver l'objectif.** Sous le chrono, un bandeau indique l'objectif du moment, sa distance et, avec la boussole, une flèche dans sa direction. Les drapeaux (D), les bases (B) et la colline (C) apparaissent aussi sur la minimap.

| Salon en capture du drapeau | Fin de partie par équipes |
| --- | --- |
| <img src="docs/lobby-ctf.png" alt="Salon : équipes, règles du mode et pose du drapeau"> | <img src="docs/end-ctf.png" alt="Fin de partie : score des équipes, captures, kills et dégâts"> |

## Fonctionnalités

- **Trois modes de jeu** : battle royale, capture du drapeau et roi de la colline, les deux derniers en équipes avec réapparition.

- **Détection des joueurs en temps réel** avec la caméra arrière : un détecteur de personnes (EfficientDet) repère les joueurs de face comme de dos.
- **Longue portée** : le jeu analyse en permanence un zoom sur le viseur. Une personne est détectée jusqu'à une trentaine de mètres, davantage dans la lunette du sniper.
- **Cadres stabilisés par le gyroscope** : quand tu tournes le téléphone, les cibles restent accrochées entre deux analyses.
- **Tir au toucher** : touche l'écran n'importe où pour tirer, reste appuyé pour le tir automatique.
- **Armes en 3D** à la première personne : fusil d'assaut, sniper et pistolet, avec recul, flamme de bouche, douilles éjectées, visée et rechargement.
- **Reconnaissance des joueurs par la tenue** : un scan relève la répartition des couleurs du haut et du bas, sans rien choisir à la main.
- **GPS et boussole** : en extérieur, le jeu sait où se trouve chaque joueur et dans quelle direction tu vises, ce qui départage deux tenues proches. L'état et la précision du GPS sont affichés dans le salon et en jeu.
- **Zones de dégâts** : tête ×2, torse ×1, bras et jambes ×0,6.
- **Trois armes** : fusil, sniper avec lunette et zoom, pistolet aux munitions illimitées.
- **Visée** : un bouton pour zoomer et réduire la dispersion.
- **Bouclier et points de vie**, avec des **kits de soin** (4 secondes sans tirer).
- **Récompenses d'élimination** : bouclier, munitions et kit de soin.
- **Ravitaillement** pour tous les survivants toutes les 90 secondes.
- **Minimap radar** dans le HUD, orientée selon la boussole : ta position, la zone, et tes coéquipiers en mode équipes.
- **Bonus radar** : pendant 8 secondes, les ennemis apparaissent sur la minimap et au-dessus de leur position réelle dans la caméra, avec leur nom et leur distance, même cachés derrière un mur. Les joueurs repérés sont prévenus.
- **Zone GPS qui rétrécit** autour du point de départ, puis **tempête finale** qui force la fin de partie.
- **Multijoueur jusqu'à 10 joueurs**, en pair-à-pair, par lien ou code.
- **Fil des éliminations**, indicateur de cible sous le viseur, écran de fin avec classement, kills et dégâts.
- **Mode spectateur** une fois éliminé.
- **Vrais sons d'armes** (enregistrements libres de droits) et vibrations.
- **Mode entraînement** solo.

## Captures d'écran

| Accueil | Salon |
| --- | --- |
| <img src="docs/home.png" alt="Écran d'accueil"> | <img src="docs/lobby.png" alt="Salon : code de partie, joueurs, tenue scannée et état du GPS"> |

| Radar actif | |
| --- | --- |
| <img src="docs/radar.png" alt="Radar actif : les ennemis apparaissent sur la minimap et dans la caméra"> | La minimap en haut à gauche suit la boussole. Pendant un scan, Léa et Max sont des points de couleur sur la carte, et Sofia, cachée derrière les arbres à 60 m, est signalée dans la vue caméra. |

| Lunette du sniper | Fin de partie |
| --- | --- |
| <img src="docs/scope.png" alt="Visée à la lunette"> | <img src="docs/end.png" alt="Classement de fin de partie"> |

Les captures de jeu viennent du mode démo (`?demo=hud`), qui remplace la caméra par un décor dessiné. Les armes sont les vrais modèles 3D du jeu.

## Armes et règles

| Arme | Dégâts | Chargeur | Réserve | Cadence | Particularité |
| --- | --- | --- | --- | --- | --- |
| Fusil | 10 | 30 | 90 | automatique | polyvalent, dispersion moyenne |
| Sniper | 60 | 5 | 15 | 1 tir / 1,3 s | lunette ×3,5, précis seulement en visée |
| Pistolet | 14 | 12 | illimitée | coup par coup | arme de secours |

| Règle | Valeur |
| --- | --- |
| Points de vie | 60, 100 ou 200 (au choix de l'hôte) |
| Bouclier | 50 au départ, +25 par élimination |
| Kits de soin | 2 au départ, 3 maximum, +50 PV chacun |
| Élimination | +25 bouclier, +30 balles de fusil, +3 de sniper, +1 soin, +1 radar |
| Ravitaillement | toutes les 90 s : munitions, +1 soin et +1 radar |
| Radar | 1 charge au départ, 2 maximum, +1 par élimination et par ravitaillement ; scan de 8 s, portée affichée 80 m |
| Hors zone | 5 PV par seconde |
| Tempête finale | 4 PV par seconde pour tout le monde |
| Réapparition (modes à objectif) | 10 s après l'élimination |

**La zone.** Si l'hôte l'active et que son GPS répond, le centre de la zone est sa position au lancement. Le rayon passe de la taille choisie (60, 150 ou 300 m) à 12 m sur la durée de la partie. La tempête démarre une minute après la fin du chrono. Sans zone, la tempête démarre dès la fin du chrono.

## Héberger le jeu sur GitHub Pages

Le jeu est un site 100 % statique, il n'y a rien à compiler.

1. Sur GitHub, ouvre **Settings → Pages** du dépôt.
2. Dans **Build and deployment**, choisis **Source : Deploy from a branch**.
3. Sélectionne la branche **`main`** et le dossier **`/ (root)`**, puis **Save**.
4. Après une à deux minutes, le jeu est en ligne sur `https://<ton-pseudo>.github.io/lensfire/`.

GitHub Pages est gratuit pour les dépôts publics. Le HTTPS fourni par GitHub Pages est indispensable : sans lui, le navigateur refuse l'accès à la caméra et au GPS.

Pour mettre le jeu à jour, il suffit de pousser sur `main`.

## Comment ça marche techniquement

```
index.html            Tous les écrans (accueil, salon, jeu, fin)
css/style.css         Styles et animations
js/main.js            Interface, boucle de jeu, HUD, tir
js/vision.js          Détection des corps et test de visée
js/color.js           Reconnaissance des joueurs (tenue + GPS)
js/geo.js             Position GPS filtrée
js/compass.js         Boussole et gyroscope : direction visée par la caméra
js/radar.js           Minimap et repères radar
js/weapon3d.js        Arme en 3D à la première personne
js/host.js            Règles de la partie (tourne chez l'hôte)
js/net.js             Connexions pair-à-pair
js/audio.js           Sons (enregistrements + effets synthétisés)
js/config.js          Tous les réglages : armes, dégâts, règles
js/demo.js            Mode démo sans caméra
assets/               Icône, polices, sons et modèles 3D des armes (glTF)
vendor/               Bibliothèques et modèle de détection embarqués
```

**Détection des joueurs.** Tout tourne dans le navigateur (WebAssembly + GPU), aucune image ne quitte le téléphone. `vision.js` enchaîne quatre étapes :

- *Un détecteur de personnes.* [EfficientDet-Lite0](https://ai.google.dev/edge/mediapipe/solutions/vision/object_detector) repère les silhouettes, de face comme de dos. À chaque image, il analyse une portion différente : un zoom ×3 sur le centre (là où se trouve le viseur), le carré central, puis les côtés. C'est le zoom sur le viseur qui donne la portée : une personne qui ne fait que 7 % de la hauteur de l'image est encore détectée, contre 45 % avec une analyse de l'image entière. Dans la lunette du sniper, le zoom passe à ×5.
- *Le suivi.* Chaque personne devient une piste : cadre lissé, identité décidée par un vote sur plusieurs images. Entre deux analyses, le gyroscope du téléphone décale les cadres quand la caméra tourne, pour qu'ils restent sur leur cible.
- *La pose.* Pour la personne visée, [MediaPipe Pose](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) précise la tête, le torse, les bras et les jambes. Sans pose (joueur de dos, trop loin), les zones sont déduites des proportions du cadre.
- *Le tir.* Un tir touche si le point visé tombe dans une des formes : un cercle pour la tête, une capsule pour le torse, des segments pour les membres. Une petite marge aide à toucher les cibles lointaines.

Si le téléphone est lent, la pose est calculée moins souvent, puis plus du tout. Ajouter `?cpu` à l'adresse force le calcul sur le processeur, utile si l'affichage se comporte bizarrement. Les seuils sont dans `DETECTION` (`js/config.js`).

**Qui ai-je touché ?** Deux indices sont combinés.

1. *La tenue.* Pendant le scan, le jeu relève sur plusieurs images la répartition des couleurs du haut (torse) et du bas (cuisses) : douze teintes et quatre niveaux de gris. Cette signature est envoyée à l'hôte. En partie, il relève de la même façon la tenue de chaque personne détectée et la compare à celles des joueurs. La comparaison tolère les changements de lumière, et le haut compte plus que le bas. Si deux joueurs sont presque aussi plausibles, le jeu ne tranche pas.
2. *Le GPS et la boussole.* Chaque téléphone connaît sa position et la direction de sa caméra. Quand tu vises quelqu'un, le jeu calcule dans quelle direction il se trouve et regarde quels joueurs sont réellement par là. Un joueur situé dans la bonne direction gagne un bonus, un joueur situé ailleurs prend une pénalité. La précision annoncée par chaque GPS est prise en compte.

La tenue décide, le GPS départage. Une personne dont la tenue ne ressemble à celle d'aucun joueur est ignorée.

**GPS et boussole.** `geo.js` lance la localisation dès l'entrée dans le salon, parce que le premier point GPS met souvent 10 à 30 secondes à arriver. Les points sont filtrés selon leur précision, et la localisation redémarre seule après une erreur. `compass.js` combine le gyroscope (rapide et fluide) et le magnétomètre (lent, mais orienté vers le nord) pour donner un cap stable, y compris sur un iPhone tenu à l'horizontale.

**Armes 3D.** Les armes sont des modèles glTF affichés avec [three.js](https://threejs.org/) dans un calque transparent au-dessus de la caméra. `weapon3d.js` les repeint (métal sombre et une couleur d'accent par arme) et les éclaire avec un petit studio virtuel pour obtenir des reflets.

**Multijoueur sans serveur.** Les téléphones se parlent directement en WebRTC grâce à [PeerJS](https://peerjs.com/). Le téléphone de l'hôte fait autorité : il reçoit les tirs, calcule les dégâts, gère la zone et diffuse l'état de la partie chaque seconde. Seule la mise en relation initiale passe par le serveur public gratuit de PeerJS.

**Positions.** Dès le salon, chaque téléphone envoie sa position GPS et sa précision à l'hôte toutes les secondes. L'hôte s'en sert pour la zone et la redistribue aux téléphones des joueurs pour la reconnaissance et le radar. Les positions des ennemis ne sont affichées que pendant un scan radar. Elles ne sortent pas de la partie et ne sont pas enregistrées.

**Modes à objectif.** Toute la logique tourne chez l'hôte, dans `js/host.js` : chaque seconde, il compare les positions GPS des joueurs en vie aux drapeaux et à la colline, fait avancer le score et diffuse l'état. Les téléphones ne font qu'afficher. La précision dépend donc du GPS (5 à 15 m), d'où des rayons de 12 et 15 m.

**Radar.** `js/radar.js` projette les positions GPS sur la minimap (rayon de 80 m, les joueurs plus loin sont des flèches au bord) en la faisant tourner selon le cap de la boussole. Pendant un scan, chaque ennemi situé dans le champ de la caméra (environ 65°) reçoit un repère à l'horizontale qui correspond à sa direction réelle. Un ennemi déjà reconnu à l'image garde son étiquette habituelle. L'hôte décompte les charges et la durée du scan, et prévient les joueurs repérés.

## Lancer le projet en local

N'importe quel serveur de fichiers statiques convient :

```bash
git clone https://github.com/MonsieurIpip/lensfire.git
cd lensfire
python3 -m http.server 8000
```

Puis ouvre `http://localhost:8000`. La caméra fonctionne sur `localhost`, mais pour tester sur un téléphone il faut du HTTPS (GitHub Pages, ou un tunnel comme `cloudflared` ou `ngrok`).

Le mode démo permet de travailler l'interface sans caméra ni réseau : `?demo=hud`, `?demo=scope`, `?demo=radar`, `?demo=lobby`, `?demo=end`, `?demo=ctf`, `?demo=koth`, `?demo=lobby-ctf`, `?demo=end-ctf`.

## Personnaliser le jeu

Tout l'équilibrage est dans [`js/config.js`](js/config.js) : dégâts, chargeurs, cadence, dispersion et zoom de chaque arme, multiplicateurs tête/torse/membres, soins, récompenses, radar (`radarStart`, `radarMax`, `radarTime`, `radarRange`), vitesse de la zone et de la tempête, tolérance de reconnaissance des tenues (`OUTFIT_MATCH_MAX`). Les modes à objectif se règlent dans `OBJ` (délai de réapparition, rayons, captures et points pour gagner) et les équipes dans `TEAMS`.

Pour ajouter une arme, ajoute une entrée dans `WEAPONS`, son nom dans `WEAPON_ORDER`, un modèle `.glb` dans `assets/models/` (déclaré dans `js/weapon3d.js`) et un son dans `assets/sounds/` (déclaré dans `js/audio.js`).

## Limites connues et dépannage

- **La caméra ne démarre pas.** Il faut ouvrir le jeu en HTTPS, dans Chrome (Android) ou Safari (iPhone), et autoriser la caméra. Les navigateurs intégrés à Instagram, Snapchat ou Messenger bloquent souvent la caméra : ouvre le lien dans le vrai navigateur.
- **Impossible de rejoindre la partie.** Les connexions directes entre téléphones passent mal sur certains réseaux mobiles (4G/5G) et Wi-Fi d'entreprise ou d'école. Le plus fiable est d'être tous sur le même Wi-Fi ou sur le partage de connexion d'un des joueurs. Pour jouer partout, ajoute un serveur TURN dans `ICE_SERVERS` (`js/config.js`).
- **« Joueur non reconnu ».** Les tenues sont trop proches ou la lumière trop faible. Scannez les tenues sur le lieu de la partie, dans la même lumière. Évitez deux joueurs en noir, gris ou blanc. Le salon signale les tenues trop proches.
- **Boussole.** Elle est sensible au métal et aux aimants (coques, voitures). Sur iPhone, il faut accepter la demande d'accès aux capteurs de mouvement à l'entrée dans la partie. Quand le GPS et la boussole sont actifs, une petite icône de boussole apparaît à côté de ton pseudo en jeu. Sinon, seule la tenue est utilisée.
- **Portée.** Au centre de l'écran, une personne est détectée jusqu'à une trentaine de mètres en plein jour, plus loin à la lunette. Sur les côtés de l'image, la portée est plus courte : c'est le viseur qui compte. La portée réelle dépend de la caméra et de la lumière.
- **Téléphone lent.** La détection demande de la puissance. Sur un téléphone ancien, les cadres se rafraîchissent moins souvent ; le gyroscope compense en partie.
- **L'hôte doit rester dans la partie.** Si son téléphone se verrouille ou quitte la page, la partie s'arrête pour tout le monde.
- **Modes à objectif.** Ils reposent entièrement sur le GPS : à jouer dehors, avec la localisation autorisée sur tous les téléphones. Un joueur sans GPS peut tirer mais ne peut ni prendre un drapeau ni tenir la colline. Espacez les bases d'au moins 50 m.
- **GPS.** Le salon affiche son état : recherche, précision, ou refus. S'il est refusé, autorise la localisation pour le site dans les réglages du navigateur (sur iPhone : Réglages → Confidentialité → Service de localisation → Safari), puis recharge la page. La précision est de 5 à 15 m en extérieur et mauvaise en intérieur : désactive la zone pour jouer dedans. En intérieur, la reconnaissance repose sur la tenue seule.
- **Radar.** Il dépend du GPS de chacun : un joueur sans GPS (ou en intérieur) n'apparaît pas, et la position affichée peut avoir 5 à 15 m d'erreur. Le bouton refuse le scan tant que ton propre GPS ne répond pas, sans consommer de charge.
- **Triche.** Le jeu fait confiance aux téléphones des joueurs. C'est fait pour jouer entre amis.
- **iPhone.** Pas de plein écran ni de vibrations dans Safari. « Ajouter à l'écran d'accueil » donne une vue plus immersive.
- **Batterie.** Caméra, détection et GPS consomment beaucoup. Prévoyez de la charge.

## Sécurité et bon sens

- Jouez dans un endroit sûr : pas près d'une route, d'un escalier ou d'un plan d'eau. On regarde son écran, pas ses pieds.
- Un groupe qui se « vise » avec des téléphones peut inquiéter. Évitez les lieux très fréquentés et prévenez les gens autour.
- Ne filmez pas les personnes qui ne jouent pas. Le jeu n'enregistre et n'envoie aucune image.

## Licence

[MIT](LICENSE).

Contenus tiers embarqués :

- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) (Apache 2.0), [PeerJS](https://github.com/peers/peerjs) (MIT) et [three.js](https://github.com/mrdoob/three.js) (MIT), dans `vendor/`.
- Modèle de détection [EfficientDet-Lite0](https://ai.google.dev/edge/mediapipe/solutions/vision/object_detector) (Apache 2.0), dans `vendor/models/`.
- Modèles 3D des armes : Low Poly Guns de [Quaternius](https://quaternius.com), domaine public (CC0). Détail dans [`assets/models/CREDITS.md`](assets/models/CREDITS.md).
- Sons : enregistrements du domaine public (CC0). Détail dans [`assets/sounds/CREDITS.md`](assets/sounds/CREDITS.md).
- Polices Barlow et Barlow Condensed (SIL Open Font License), dans `assets/fonts/`.
