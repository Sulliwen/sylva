// Interface language: French, English or Simplified Chinese.
// Static text in index.html carries data-i18n (text), data-i18n-title and
// data-i18n-aria (aria-label) keys. Dynamic text calls t().
const fr={
  pageTitle:"Sylva · Bac à sable et essais sur bois",
  tagline:"Essais dynamiques sur bois",
  language:"Langue",
  mode:"Mode", sandbox:"Bac à sable", tests:"Essais",
  downloadTitle:"Télécharger le relevé de la simulation", download:"↓ Données CSV",
  scenario:"Scénario", canvas:"Simulation 3D du panneau de bois", loading:"Ouverture du calcul…",
  interaction:"Interaction", launch:"Lancer", press:"Presser", grab:"Saisir", hammer:"Marteau", camera:"Caméra",
  recenter:"Recentrer la vue", view:"↺ Vue",
  singleTitle:"Avancer de quatre pas de calcul et suspendre", singleAria:"Avancer d’une image",
  pace:"Vitesse de simulation", newPanel:"↺ Panneau neuf",
  full:"Ensemble", close:"Détail", cut:"Coupe", body:"Contact", wire:"Maillage", resetView:"Rétablir la vue",
  restart:"Lire depuis le début", play:"Lecture ou pause", prev:"Image précédente", next:"Image suivante",
  time:"Temps", speed:"Vitesse de lecture", slow:"Lent", normal:"Normal", fast:"Rapide",
  liveSettings:"Paramètres en direct",
  hammerBase:"Vitesse de base", hammerBaseNote:"Clic court. Maintenir ajoute jusqu’à 2,5 m/s.",
  hammerMass:"Masse de la tête", power:"Puissance de frappe",
  lock:"Verrouiller la cible", lockNote:"Dernier point frappé ou centre du panneau.",
  extractTitle:"Augmenter la traction pour retirer la tête", extract:"Dégager",
  diameter:"Diamètre", mass:"Masse", velocity:"Vitesse initiale",
  gapTitle:"Écart entre la bille et le bois au départ, mesuré perpendiculairement au panneau",
  gap:"Distance de lancer", direction:"Direction",
  straightenTitle:"Lancer à nouveau perpendiculairement au panneau", straighten:"Redresser",
  ctrlHint:"Maintiens Ctrl et déplace la souris pour orienter la flèche, puis clique.",
  depth:"Course dans le bois", panel:"Panneau", fracture:"Rupture", thickness:"Épaisseur",
  thicknessNote:"Changer l’épaisseur remet le panneau et le relevé à zéro.",
  grain:"Fibres", horizontal:"Horizontales", vertical:"Verticales",
  stiffness:"Rigidité", strength:"Résistance à la rupture",
  display:"Affichage", damageView:"Dommages",
  fieldShown:"Champ affiché", wood:"Bois", plastic:"Écrasement", stress:"Contrainte", damage:"Rupture",
  instant:"Mesures instantanées", probe:"Déplacement de la sonde", compaction:"Écrasement maximal",
  broken:"Faces séparées", energy:"Bilan d’énergie", residual:"Écart du bilan",
  liveReadings:"Mesures en direct", flex:"Flèche du panneau", flexPeak:"Flèche maximale",
  liveBroken:"Liaisons rompues", loose:"Masse détachée",
  liveFoot:"Modèle réduit · Valeurs indicatives · Espace pour suspendre",
  history:"Historique de l’essai",
  extremeTitle:"Aller à la plus grande valeur absolue de la courbe échantillonnée", extreme:"Voir le pic",
  channel:"Mesure à tracer", chLoad:"Réaction (kN)", chProbe:"Déplacement (mm)", chSpeed:"Vitesse de sonde (m/s)",
  chPlastic:"Écrasement (%)", chSeparated:"Faces séparées", chCrush:"Écrasement (J)", chFracture:"Rupture (J)",
  chError:"Écart du bilan (J)", signal:"Historique cliquable, temps en millisecondes",
  summary:"Bilan de l’essai complet", peak:"Réaction maximale", detached:"Masse détachée finale",
  drift:"Écart énergétique maximal",
  replayFoot:"Relecture ralentie · Déplacements à l’échelle réelle · Modèle expérimental",
  // Replay
  slam:["Claquement","Arrêt sur le dormant"], pad:["Tampon souple","Flexion du panneau"],
  dent:["Bille","Empreinte locale"], punch:["Poinçon plat","Choc sur porte pleine"],
  wedge:["Coin","Fendage local"], panelScene:["Panneau mince","Rupture du remplissage"],
  fieldWood:"Le veinage illustre le repère du bois. Les nouvelles faces de fissure sont plus foncées.",
  fieldStress:"Norme de la première contrainte de Piola, en MPa. La couleur sature au maximum de la légende.",
  fieldPlastic:"Déformation permanente en compression. Le plus grand des trois raccourcissements plastiques est affiché.",
  fieldDamage:"Endommagement maximal des interfaces de chaque élément. À 100 %, la face a perdu toute cohésion.",
  enMotion:"Mouvement", enElastic:"Stockage élastique", enCrush:"Écrasement", enFracture:"Rupture", enOther:"Autres pertes",
  loadError:"Impossible de charger la vue. Utilisez un navigateur récent avec WebGL 2. ",
  infill:"Remplissage", door:"Porte", spruce:"Épicéa",
  frameReaction:"Réaction du dormant", axialReaction:"Réaction axiale",
  meta:v=>v.cells+" éléments · "+v.mass+" kg · "+v.steps+" pas de "+v.dt+" µs",
  peakAt:v=>v.force+" kN à "+v.time+" ms",
  tip:v=>"Élément "+v.cell+"<br>‖P‖ "+v.stress+" MPa<br>Écrasé "+v.plastic+" %<br>Dommage "+v.damage+" %",
  helpOrbit:"Glisser pour tourner · Molette pour zoomer",
  helpLive:"Clic molette pour tourner · Molette pour zoomer",
  // Sandbox
  impactName:"Impact",
  impactHint:"Clique sur le bois pour lancer la bille à cet endroit. Maintiens Ctrl et déplace la souris pour l’orienter, comme une fronde : la bille part à l’opposé de la souris. Les impacts se cumulent.",
  pressName:"Pression", pressHint:"Maintiens le clic et déplace la bille sur le bois. Un clic court effectue une pression complète.",
  gripName:"Traction", gripHint:"Saisis le panneau ou un morceau détaché et glisse pour le déplacer. Relâche pour le laisser libre.",
  hammerName:"Marteau en acier",
  hammerHint:"Maintiens le clic gauche pour charger la frappe, puis relâche-le. Plus tu le gardes enfoncé, plus le coup est rapide. Clique à droite pour rappeler le marteau à tout moment. La tête suit la souris, même pendant la frappe ou le retour.",
  orbitName:"Caméra", orbitHint:"Glisse pour tourner autour du panneau. Zoome avec la molette ou pince avec deux doigts.",
  impactTitle:"Clique pour lancer la bille", pressTitle:"Appuie et glisse sur le bois",
  gripTitle:"Tire sur le panneau", orbitTitle:"Glisse pour faire tourner la vue",
  perpendicular:"Perpendiculaire", nearlyPerpendicular:"Presque perpendiculaire",
  from:{top:"depuis le haut",bottom:"depuis le bas",left:"depuis la gauche",right:"depuis la droite",
    topLeft:"depuis le haut à gauche",topRight:"depuis le haut à droite",
    bottomLeft:"depuis le bas à gauche",bottomRight:"depuis le bas à droite"},
  released:"Relâché",
  freeing:"Dégagement", braked:"Retour freiné", returning:"Retour",
  idle:"Prêt", striking:"Frappe", holding:"En appui", stuck:"Tête coincée",
  hits:n=>n+(n===1?" coup":" coups"),
  passed:"Tête passée", reach:v=>"Avance max. "+v+" mm",
  assisted:" · Dégagement assisté", brakedNote:" · Retour freiné", freeReturn:" · Retour libre",
  headSize:"Tête de 50 mm de diamètre",
  titleLocked:"Clique pour frapper la cible", titleAim:"Vise et clique pour frapper",
  titleStrike:"Frappe en cours", titleHold:"Relâche pour retirer la tête", titleStuck:"Tête coincée dans le bois",
  ballReturn:"Retour de la bille",
  paused:"Pause", resting:"Au repos", ready:"Prêt",
  liveMeta:v=>"Temps simulé "+v.time+" s · "+v.points+" points · Pas de "+v.dt+" ms",
  pause:"Ⅱ Pause", resume:"▶ Reprendre",
  liveSpecimen:v=>"En direct · 660 × 396 × "+v+" mm"
};

const en={
  pageTitle:"Sylva · Wood sandbox and tests",
  tagline:"Dynamic tests on wood",
  language:"Language",
  mode:"Mode", sandbox:"Sandbox", tests:"Tests",
  downloadTitle:"Download the simulation log", download:"↓ CSV data",
  scenario:"Scenario", canvas:"3D simulation of the wood panel", loading:"Loading the simulation…",
  interaction:"Interaction", launch:"Launch", press:"Press", grab:"Grab", hammer:"Hammer", camera:"Camera",
  recenter:"Recentre the view", view:"↺ View",
  singleTitle:"Advance four solver steps and pause", singleAria:"Advance one frame",
  pace:"Simulation speed", newPanel:"↺ New panel",
  full:"Overview", close:"Detail", cut:"Section", body:"Indenter", wire:"Mesh", resetView:"Reset the view",
  restart:"Play from the start", play:"Play or pause", prev:"Previous frame", next:"Next frame",
  time:"Time", speed:"Playback speed", slow:"Slow", normal:"Normal", fast:"Fast",
  liveSettings:"Live settings",
  hammerBase:"Base speed", hammerBaseNote:"Short click. Holding adds up to 2.5 m/s.",
  hammerMass:"Head mass", power:"Strike power",
  lock:"Lock the target", lockNote:"Last point struck, or the panel centre.",
  extractTitle:"Pull harder to free the head", extract:"Free",
  diameter:"Diameter", mass:"Mass", velocity:"Initial speed",
  gapTitle:"Distance between the ball and the wood at launch, measured perpendicular to the panel",
  gap:"Launch distance", direction:"Direction",
  straightenTitle:"Launch perpendicular to the panel again", straighten:"Straighten",
  ctrlHint:"Hold Ctrl and move the mouse to aim the arrow, then click.",
  depth:"Travel into the wood", panel:"Panel", fracture:"Fracture", thickness:"Thickness",
  thicknessNote:"Changing the thickness resets the panel and the log.",
  grain:"Grain", horizontal:"Horizontal", vertical:"Vertical",
  stiffness:"Stiffness", strength:"Fracture strength",
  display:"Display", damageView:"Damage",
  fieldShown:"Field shown", wood:"Wood", plastic:"Crushing", stress:"Stress", damage:"Fracture",
  instant:"Instant readings", probe:"Probe displacement", compaction:"Peak crushing",
  broken:"Separated faces", energy:"Energy balance", residual:"Balance error",
  liveReadings:"Live readings", flex:"Panel deflection", flexPeak:"Peak deflection",
  liveBroken:"Broken links", loose:"Detached mass",
  liveFoot:"Reduced model · Indicative values · Space to pause",
  history:"Test history",
  extremeTitle:"Jump to the largest absolute value of the sampled curve", extreme:"Show peak",
  channel:"Quantity to plot", chLoad:"Reaction (kN)", chProbe:"Displacement (mm)", chSpeed:"Probe speed (m/s)",
  chPlastic:"Crushing (%)", chSeparated:"Separated faces", chCrush:"Crushing (J)", chFracture:"Fracture (J)",
  chError:"Balance error (J)", signal:"Clickable history, time in milliseconds",
  summary:"Whole-test summary", peak:"Peak reaction", detached:"Final detached mass",
  drift:"Peak energy error",
  replayFoot:"Slow-motion replay · Displacements at true scale · Experimental model",
  slam:["Slam","Stop against the frame"], pad:["Soft pad","Panel bending"],
  dent:["Ball","Local dent"], punch:["Flat punch","Blow on a solid door"],
  wedge:["Wedge","Local splitting"], panelScene:["Thin panel","Infill fracture"],
  fieldWood:"The grain shows the wood axes. New crack faces are darker.",
  fieldStress:"Norm of the first Piola stress, in MPa. The colour saturates at the top of the legend.",
  fieldPlastic:"Permanent compressive strain. The largest of the three plastic shortenings is shown.",
  fieldDamage:"Largest interface damage of each element. At 100 %, the face has lost all cohesion.",
  enMotion:"Motion", enElastic:"Elastic storage", enCrush:"Crushing", enFracture:"Fracture", enOther:"Other losses",
  loadError:"Cannot load the view. Use a recent browser with WebGL 2. ",
  infill:"Infill", door:"Door", spruce:"Spruce",
  frameReaction:"Frame reaction", axialReaction:"Axial reaction",
  meta:v=>v.cells+" elements · "+v.mass+" kg · "+v.steps+" steps of "+v.dt+" µs",
  peakAt:v=>v.force+" kN at "+v.time+" ms",
  tip:v=>"Element "+v.cell+"<br>‖P‖ "+v.stress+" MPa<br>Crushed "+v.plastic+" %<br>Damage "+v.damage+" %",
  helpOrbit:"Drag to rotate · Wheel to zoom",
  helpLive:"Middle-click to rotate · Wheel to zoom",
  impactName:"Impact",
  impactHint:"Click on the wood to launch the ball there. Hold Ctrl and move the mouse to aim it like a slingshot: the ball flies away from the mouse. Impacts add up.",
  pressName:"Pressing", pressHint:"Hold the click and move the ball over the wood. A short click performs a full press.",
  gripName:"Pulling", gripHint:"Grab the panel or a loose piece and drag to move it. Release to let it go.",
  hammerName:"Steel hammer",
  hammerHint:"Hold the left button to charge the strike, then release it. The longer you hold, the faster the blow. Right-click to recall the hammer at any time. The head follows the mouse, even while striking or returning.",
  orbitName:"Camera", orbitHint:"Drag to orbit the panel. Zoom with the wheel or pinch with two fingers.",
  impactTitle:"Click to launch the ball", pressTitle:"Press and drag on the wood",
  gripTitle:"Pull on the panel", orbitTitle:"Drag to rotate the view",
  perpendicular:"Perpendicular", nearlyPerpendicular:"Nearly perpendicular",
  from:{top:"from above",bottom:"from below",left:"from the left",right:"from the right",
    topLeft:"from the upper left",topRight:"from the upper right",
    bottomLeft:"from the lower left",bottomRight:"from the lower right"},
  released:"Released",
  freeing:"Freeing", braked:"Braked return", returning:"Return",
  idle:"Ready", striking:"Strike", holding:"Bearing", stuck:"Head stuck",
  hits:n=>n+(n===1?" hit":" hits"),
  passed:"Head went through", reach:v=>"Max. travel "+v+" mm",
  assisted:" · Assisted freeing", brakedNote:" · Braked return", freeReturn:" · Free return",
  headSize:"50 mm diameter head",
  titleLocked:"Click to strike the target", titleAim:"Aim and click to strike",
  titleStrike:"Striking", titleHold:"Release to pull the head back", titleStuck:"Head stuck in the wood",
  ballReturn:"Ball returning",
  paused:"Paused", resting:"At rest", ready:"Ready",
  liveMeta:v=>"Simulated time "+v.time+" s · "+v.points+" points · Step "+v.dt+" ms",
  pause:"Ⅱ Pause", resume:"▶ Resume",
  liveSpecimen:v=>"Live · 660 × 396 × "+v+" mm"
};

const zh={
  pageTitle:"Sylva · 木材沙盒与试验",
  tagline:"木材动态试验",
  language:"语言",
  mode:"模式", sandbox:"沙盒", tests:"试验",
  downloadTitle:"下载模拟记录", download:"↓ CSV 数据",
  scenario:"场景", canvas:"木板的三维模拟", loading:"正在加载计算…",
  interaction:"交互", launch:"投掷", press:"按压", grab:"抓取", hammer:"锤子", camera:"视角",
  recenter:"视角复位", view:"↺ 视角",
  singleTitle:"前进四个计算步并暂停", singleAria:"前进一帧",
  pace:"模拟速度", newPanel:"↺ 新木板",
  full:"整体", close:"细节", cut:"剖面", body:"压头", wire:"网格", resetView:"重置视角",
  restart:"从头播放", play:"播放或暂停", prev:"上一帧", next:"下一帧",
  time:"时间", speed:"播放速度", slow:"慢", normal:"正常", fast:"快",
  liveSettings:"实时参数",
  hammerBase:"基础速度", hammerBaseNote:"短按。按住最多再加 2.5 m/s。",
  hammerMass:"锤头质量", power:"击打力度",
  lock:"锁定目标", lockNote:"上一次击打点，或木板中心。",
  extractTitle:"加大拉力以拔出锤头", extract:"拔出",
  diameter:"直径", mass:"质量", velocity:"初速度",
  gapTitle:"发射时球与木材之间的距离，垂直于木板测量",
  gap:"发射距离", direction:"方向",
  straightenTitle:"恢复为垂直于木板发射", straighten:"摆正",
  ctrlHint:"按住 Ctrl 并移动鼠标调整箭头方向，然后点击。",
  depth:"压入深度", panel:"木板", fracture:"断裂", thickness:"厚度",
  thicknessNote:"更改厚度会重置木板和记录。",
  grain:"纹理", horizontal:"水平", vertical:"竖直",
  stiffness:"刚度", strength:"断裂强度",
  display:"显示", damageView:"损伤",
  fieldShown:"显示的场", wood:"木材", plastic:"压溃", stress:"应力", damage:"断裂",
  instant:"瞬时测量", probe:"探头位移", compaction:"最大压溃",
  broken:"分离面", energy:"能量平衡", residual:"平衡误差",
  liveReadings:"实时测量", flex:"木板挠度", flexPeak:"最大挠度",
  liveBroken:"断开的连接", loose:"脱落质量",
  liveFoot:"简化模型 · 数值仅供参考 · 空格键暂停",
  history:"试验历程",
  extremeTitle:"跳到采样曲线绝对值最大处", extreme:"查看峰值",
  channel:"绘制的量", chLoad:"反力 (kN)", chProbe:"位移 (mm)", chSpeed:"探头速度 (m/s)",
  chPlastic:"压溃 (%)", chSeparated:"分离面", chCrush:"压溃 (J)", chFracture:"断裂 (J)",
  chError:"平衡误差 (J)", signal:"可点击的历程曲线，时间单位为毫秒",
  summary:"完整试验汇总", peak:"最大反力", detached:"最终脱落质量",
  drift:"最大能量误差",
  replayFoot:"慢放回放 · 位移为真实比例 · 实验模型",
  slam:["猛关","撞上门框"], pad:["软垫","木板弯曲"],
  dent:["球","局部压痕"], punch:["平头冲头","撞击实木门"],
  wedge:["楔子","局部劈裂"], panelScene:["薄木板","嵌板断裂"],
  fieldWood:"纹理表示木材的方向。新的裂纹面颜色更深。",
  fieldStress:"第一 Piola 应力的范数，单位 MPa。颜色在图例最大值处饱和。",
  fieldPlastic:"压缩永久变形。显示三个塑性缩短量中的最大值。",
  fieldDamage:"每个单元界面的最大损伤。达到 100 % 时，该面已完全失去黏结。",
  enMotion:"运动", enElastic:"弹性储能", enCrush:"压溃", enFracture:"断裂", enOther:"其他损耗",
  loadError:"无法加载视图。请使用支持 WebGL 2 的新版浏览器。",
  infill:"嵌板", door:"门", spruce:"云杉",
  frameReaction:"门框反力", axialReaction:"轴向反力",
  meta:v=>v.cells+" 个单元 · "+v.mass+" kg · "+v.steps+" 步，每步 "+v.dt+" µs",
  peakAt:v=>v.force+" kN，"+v.time+" ms 时",
  tip:v=>"单元 "+v.cell+"<br>‖P‖ "+v.stress+" MPa<br>压溃 "+v.plastic+" %<br>损伤 "+v.damage+" %",
  helpOrbit:"拖动旋转 · 滚轮缩放",
  helpLive:"按住中键旋转 · 滚轮缩放",
  impactName:"冲击",
  impactHint:"点击木材，在该处发射球。按住 Ctrl 并移动鼠标瞄准，像弹弓一样：球朝鼠标的反方向飞出。冲击效果会累积。",
  pressName:"按压", pressHint:"按住鼠标，在木材上移动球。短按会完成一次完整按压。",
  gripName:"拉拽", gripHint:"抓住木板或脱落的碎块，拖动来移动它。松开即放手。",
  hammerName:"钢锤",
  hammerHint:"按住左键蓄力，然后松开击打。按得越久，击打越快。随时点击右键收回锤子。锤头跟随鼠标，击打或回程时也一样。",
  orbitName:"视角", orbitHint:"拖动以围绕木板旋转。用滚轮或双指捏合缩放。",
  impactTitle:"点击发射球", pressTitle:"在木材上按住并拖动",
  gripTitle:"拉拽木板", orbitTitle:"拖动以旋转视角",
  perpendicular:"垂直", nearlyPerpendicular:"接近垂直",
  from:{top:"来自上方",bottom:"来自下方",left:"来自左侧",right:"来自右侧",
    topLeft:"来自左上方",topRight:"来自右上方",bottomLeft:"来自左下方",bottomRight:"来自右下方"},
  released:"已松开",
  freeing:"拔出中", braked:"受阻回程", returning:"回程",
  idle:"就绪", striking:"击打", holding:"压住", stuck:"锤头卡住",
  hits:n=>"已击打 "+n+" 次",
  passed:"锤头已穿透", reach:v=>"最大行程 "+v+" mm",
  assisted:" · 辅助拔出", brakedNote:" · 受阻回程", freeReturn:" · 自由回程",
  headSize:"锤头直径 50 mm",
  titleLocked:"点击击打目标", titleAim:"瞄准并点击击打",
  titleStrike:"击打中", titleHold:"松开以收回锤头", titleStuck:"锤头卡在木材中",
  ballReturn:"球正在返回",
  paused:"已暂停", resting:"静止", ready:"就绪",
  liveMeta:v=>"模拟时间 "+v.time+" s · "+v.points+" 个点 · 步长 "+v.dt+" ms",
  pause:"Ⅱ 暂停", resume:"▶ 继续",
  liveSpecimen:v=>"实时 · 660 × 396 × "+v+" mm"
};

export const languages={fr:{name:"Français",tag:"fr",locale:"fr-FR",text:fr},
  en:{name:"English",tag:"en",locale:"en-GB",text:en},
  zh:{name:"中文",tag:"zh-CN",locale:"zh-CN",text:zh}};

function initial() {
  // A ?lang= link wins over the remembered choice, which wins over the browser.
  const asked=new URLSearchParams(location.search).get("lang");
  if(languages[asked]) return asked;
  try {
    const saved=localStorage.getItem("sylva-lang");
    if(languages[saved]) return saved;
  } catch {}
  for(const tag of navigator.languages||[navigator.language||""]) {
    const code=tag.slice(0,2).toLowerCase();
    if(languages[code]) return code;
  }
  return "fr";
}

let lang=initial();
const formats=new Map();
const listeners=[];

export const current=()=>lang;
export function t(key,vars) {
  const value=languages[lang].text[key]??fr[key]??key;
  return typeof value==="function"?value(vars):value;
}
// Decimal numbers in the reader's convention, with a fixed count of decimals.
export function num(v,d=1) {
  const id=lang+d;
  if(!formats.has(id)) formats.set(id,new Intl.NumberFormat(languages[lang].locale,
    {minimumFractionDigits:d,maximumFractionDigits:d}));
  return formats.get(id).format(v);
}
export function translate(root=document) {
  document.documentElement.lang=languages[lang].tag;
  document.title=t("pageTitle");
  for(const node of root.querySelectorAll("[data-i18n]")) node.textContent=t(node.dataset.i18n);
  for(const node of root.querySelectorAll("[data-i18n-title]")) node.title=t(node.dataset.i18nTitle);
  for(const node of root.querySelectorAll("[data-i18n-aria]")) node.setAttribute("aria-label",t(node.dataset.i18nAria));
}
export function onLanguage(fn) {listeners.push(fn);}
export function setLanguage(code) {
  if(!languages[code] || code===lang) return;
  lang=code;
  try {localStorage.setItem("sylva-lang",code);} catch {}
  translate();
  for(const fn of listeners) fn();
}
